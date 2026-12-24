# Decisions (ADR, short form)

Each entry: what was decided, why, and what it costs.

## 1. SQLite (`node:sqlite`, FTS5) instead of PostgreSQL
The brief asks for a real database. The development environment had no network, so a PostgreSQL driver could not be
installed; `node:sqlite` ships with Node 22. All SQL lives in `src/server/db.ts` and `src/server/repo.ts`; routes, the AI
engine and the scripts only call repository functions, so moving to PostgreSQL means re-implementing those two files.
Cost: one writer at a time and a single-node deployment. That is fine for a homework helper on one small server; it is
not fine for horizontal scaling.

## 2. TypeScript runs directly on Node 22 (type stripping), esbuild only for the shipped bundles
Scripts, tests and the dev server run `.ts` files with plain `node` (needs Node ≥ 22.18, hence `engines`). `scripts/build.ts`
bundles the web app and the server with esbuild, so production needs neither TypeScript nor `node_modules`.
Consequence: only erasable syntax is allowed (`erasableSyntaxOnly`: no enums, no parameter properties).

## 3. No exercise texts are shipped
Textbook exercises are protected by copyright. The app finds an exact task only among texts that users chose to share
(opt-in, off by default) or that the operator imported (`scripts/import-exercises.ts`). A similar task is always labelled
“similar” with its similarity score and is never presented as the original. Cost: on day one the exact-match feature has
nothing to match; the catalog and the solver still work.

## 4. Catalog = verified metadata only
Every entry cites the page it was read from, and a field no retrieved page confirmed is `null` instead of a guess.
`scripts/check-catalog.ts` enforces the machine-checkable part (schema, unique ids, valid ISBN check digits, no answer-key
sites, Russian notes). Cost: 60 entries, not a complete market.

## 5. Covers are fetched by the server, never stored and never hot-linked
Covers belong to publishers, so the repository holds only their addresses (`data/covers.json`). The server fetches from an
allow-list of hosts, checks that the bytes are an image and serves them from the app's own address, which keeps the page
policy strict (`img-src 'self'`). See `docs/covers.md`. Cost: live fetching depends on the operator's network and on the
shops keeping their pages.

## 6. AI behind a provider seam, keys only on the server
`AiProvider` (`src/server/ai/types.ts`) is the only thing the engine knows. Groq (default model `qwen/qwen3.8-27b`), Google
Gemini (through its OpenAI-compatible endpoint), Anthropic, any OpenAI-compatible API and the built-in solver implement it;
Groq, Gemini and OpenAI share one chat-completions implementation (`providers/chat.ts`) that drops optional fields
(`response_format`, reasoning options) and retries once when a model rejects them, strips `<think>` blocks from answers,
and retries once on 429/5xx (honouring `Retry-After` up to 4 s). Keys are read only on the server. For computational tasks the engine cross-checks a model's final answer against the built-in
solver where it can, and the result says whether the answer was AI-only, source-based or combined. Cost: an extra
code path per provider; models that cannot return the requested JSON shape are reported as `bad_output`, not hidden.

Cloudflare Workers AI is a fourth implementation on the same chat code (`providers/cloudflare.ts`). Two things differ from
the others. (1) The address holds the account id: it is read from `CLOUDFLARE_ACCOUNT_ID` and checked (32 hex digits, so
nothing else can end up in a URL); when empty it is looked up once from the token (`GET /accounts`) and remembered, and if the
token has no right to list accounts the message names the variable to set instead of guessing. (2) The free plan has a daily
allowance (10 000 neurons), and Cloudflare answers 429 with error code 3036 when it is spent. A plain 429 means "wait a
moment" and is retried, but a spent daily allowance would only be hammered, so the HTTP layer recognises that one body and
raises a separate `quota` kind: not retried, reported as `quota_exceeded` with the reset time. The body is only matched, never
quoted. The default model is one that Cloudflare lists as available on the Free plan; paid-only models return 403 and are
reported as an access problem. The token is read from the environment only, registered with the logger's secret masker, and a
`cf…_` pattern is masked even if it was never registered. Cost: the free-plan facts (allowance, models, error code) come from
Cloudflare's documentation at the time of writing and no real call was made, so they can be out of date; photo reading
through this endpoint is unverified and can be switched off with `CLOUDFLARE_VISION=false`.

## 7. No background push notifications
Web Push needs a push service and per-device subscriptions that the deployment would have to own. Reminders therefore work
while the app is open, and the settings screen says so instead of offering a toggle that cannot work.

## 8. Own router and settings registry instead of libraries
A small History-API router (`src/web/lib/router.tsx`) and one registry (`src/web/store/registry.ts`) that drives the settings
screens, search, defaults, reset, validation (`coerce`), profiles and sync. Adding a setting is one entry. A platform limit
is declared on the setting (`platforms` + `unsupported`), so an unsupported setting is shown disabled with the reason instead
of pretending to work. `tests/settingsRegistry.test.ts` guards the registry (unique ids, defaults valid, broken stored data
falls back, every setting is read by some code); what each setting actually does is exercised by the browser suites.
Cost: less ecosystem, more code owned.

## 9. Client address behind a proxy: count hops from the right
`TRUST_PROXY` is the number of reverse proxies in front of the app (0 = none, `true` = 1). Each proxy appends the address it
received the request from to `X-Forwarded-For`, so the client is the N-th entry from the right; everything to its left is
written by the client and ignored. Taking the first entry (the common shortcut) lets anyone invent an address per request
and escape every per-IP limit, including the daily quota that protects the operator's AI key. If the header is shorter than
promised or malformed the connection's own address is used. Cost: with an unexpected number of proxies, visitors can share
one bucket (too strict, never too lax), which `RATE_GLOBAL_PER_MIN` and the daily limits can absorb.

## 10. Theory section: written for the project, data-only, proofs or an honest note
Definitions, theorems and proofs for geometry and algebra (grades 7–9 so far) live in `data/theory/<subject>-<grade>.json`.
They are written in our own words after the school programme and do **not** quote any textbook (the page says so): the
publishers' texts are protected, and numbering and the order of proofs differ between textbooks anyway. Each theorem-like
record (theorem, corollary, property, criterion, formula) must carry either a `proof` or a `proofNote` that says why there is
none (for example "the proof needs limits, beyond the course"); `checkTheory` fails otherwise, so nothing is stated without
one of the two. Every formula must render in KaTeX (`scripts/check-theory.ts`, `tests/theory.test.ts`). The server reads the
folder at start, validates it with zod and refuses to boot on a broken file, naming the file and the path; a new grade or
subject is one more file. The API (`/api/theory`, `/api/theory/:subject/:grade`, `/api/theory/search`) is cached by the
service worker like the catalog, so the section also reads offline after the first visit. Costs: no figures (constructions
are described in words, SVG diagrams are a later step); the material was not reviewed by a teacher and may contain slips;
search is a small in-memory index (stems + keyword weights), not full-text SQL, which is fine at this size.

## 11. Data on the device is kept per person; the account is where devices meet
Everything the app writes to the device goes through `src/web/lib/scope.ts`: the guest keeps the plain key names, an account's keys are
`solvex.u.<id>.…`, and `solvex.scope` says whose data is on screen (`public/boot.js` reads the same pointer, so the first paint already
has the right colours). The server stays the authority on who is signed in; the pointer only picks what is shown.
- A guest's data is never merged into an account. The one exception is the update to this scheme: a device where somebody was already signed
  in moves what was under the plain names to that account, because it was what they saw.
- Signing out takes the account's data off the device (after asking, if some solutions exist only there). A session the server ends
  (expired, closed elsewhere) hides the data but keeps it, since it may be the only copy. At most three hidden accounts are kept.
- A sign-out made without a network is remembered and finished later; the old session is not taken up again in between.
- Changes that could not reach the account wait in an outbox. When the account's history is read, the account wins except for what is still
  waiting. An entry disappears from the device only if this device has seen it in the account (or saved it hours ago): a server that came back
  from an older copy cannot take the only copy of a solution away. Settings are one blob, the newer `updatedAt` wins as a whole.
- Another tab's sign-in or sign-out is followed at once (`storage` event), and work that waited for the network checks the pointer before it
  writes or sends, so a tab the phone had put to sleep cannot mix two people.

## 12. The answer is shown while the model writes it
`POST /api/solve/stream` answers with server-sent events (`meta`, `delta`, `reset`, `result` or `error`); `POST /api/solve` stays for
everything else. The model still writes one JSON object: `src/server/ai/liveReader.ts` reads its strings as they arrive for the
preview, and the finished text is then parsed and checked exactly as before, so what is shown in the end never depends on the preview.
- Streaming requests do not ask for JSON mode (Workers AI cannot stream it); an unreadable answer is taken back and asked for again in
  one piece, with JSON mode.
- Formulas: models often write `\frac` with one backslash, which JSON reads as a form feed; such commands are recognised
  (`src/server/ai/latex.ts`) before parsing.
- «Стоп» and leaving the page abort the provider request. A question that reached the model counts once against the daily limit, a
  failure of the provider before the first word does not, a stopped answer is never saved.
- A restart closes open streams with a message, so that the last copy of the data is written in time.
- Which model: the person's choice, else by the task (`src/server/ai/route.ts`): proofs, olympiad and long senior problems get the
  strong model, short simple ones the fast one; a model that fails is left alone for an hour. These are rules of thumb, not a measure of
  difficulty.

## 13. Liquid tabs: a layer on top of the click, never instead of it

The bottom bar and every segmented control keep their ordinary click. `lib/liquid.ts` only adds a gesture on top: after 180 ms of
holding, or 8 px of sideways movement, a drop of glass follows the finger; letting go over an item clicks that item, so links,
`onChange` and keyboard behaviour stay in one place. Consequences:

- A short hold is still a tap to the browser, so its own click that follows is swallowed once (script and keyboard clicks pass).
- A control whose options do not fit the width keeps its scroll gesture and gets no drop (the settings' four-way theme mode on a phone).
- Vertical swipes that start on a segmented control still scroll the page (`touch-action: pan-y`).
- With motion off the drop follows the finger without swelling; without blur it is a flat tint.
- `navigator.vibrate` does not exist on iPhone, so the ticks while crossing items are felt on Android only.

