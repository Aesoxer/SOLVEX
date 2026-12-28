import { existsSync, readFileSync } from 'node:fs';
import { z } from 'zod';
import { numberingFileSchema, textbookSchema } from '../shared/schemas.ts';
import type { Numbering, Textbook } from '../shared/types.ts';
import type { App } from './app.ts';
import { createApp } from './app.ts';
import { createEngine } from './ai/engine.ts';
import type { Engine } from './ai/engine.ts';
import { createOcrService } from './ai/ocr.ts';
import { createCoverService } from './covers.ts';
import type { CoverService } from './covers.ts';
import type { OcrService } from './ai/ocr.ts';
import { createAnthropicProvider } from './ai/providers/anthropic.ts';
import { createGeminiProvider } from './ai/providers/gemini.ts';
import { createCloudflareProvider } from './ai/providers/cloudflare.ts';
import { createGroqProvider } from './ai/providers/groq.ts';
import { createLocalProvider } from './ai/providers/local.ts';
import { createOpenAiProvider } from './ai/providers/openai.ts';
import type { AiProvider } from './ai/types.ts';
import type { Config } from './config.ts';
import { openDb } from './db.ts';
import type { Db } from './db.ts';
import { createLogger, registerSecret } from './logger.ts';
import { createMonitor } from './monitor.ts';
import type { Monitor } from './monitor.ts';
import { createOwnerService } from './owner.ts';
import type { OwnerService } from './owner.ts';
import type { Logger } from './logger.ts';
import type { Storage } from './storage.ts';
import { createRepos } from './repo.ts';
import type { Repos } from './repo.ts';
import type { TheoryIndex } from '../shared/theory.ts';
import { loadTheory } from './theory.ts';

export function loadCatalog(file: string): Textbook[] {
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
  const list = Array.isArray(raw) ? raw : (raw as { textbooks?: unknown }).textbooks;
  return z.array(textbookSchema).parse(list) as Textbook[];
}

/** Numbers of each textbook (data/numbering.json). Without the file the pages simply show open grids. */
export function loadNumbering(file: string): Map<string, Numbering> {
  if (!existsSync(file)) return new Map();
  return new Map(Object.entries(numberingFileSchema.parse(JSON.parse(readFileSync(file, 'utf8'))).items));
}

export interface Context {
  config: Config;
  db: Db;
  repos: Repos;
  engine: Engine;
  ocr: OcrService;
  covers: CoverService;
  app: App;
  log: Logger;
  owner: OwnerService;
  monitor: Monitor;
  /** the copy of the database outside the server, when one was asked for */
  storage: Storage | null;
  catalog: Textbook[];
  theory: TheoryIndex;
  close(): void;
}

/** Wires everything together. Tests pass their own providers and an in-memory database. */
export function buildContext(config: Config, extra: { providers?: AiProvider[]; log?: Logger; covers?: CoverService; storage?: Storage } = {}): Context {
  for (const key of [config.ai.groq.apiKey, config.ai.gemini.apiKey, config.ai.cloudflare.apiKey, config.ai.anthropic.apiKey, config.ai.openai.apiKey, config.owner.key, config.storage.kv.token]) registerSecret(key);
  const log = extra.log ?? createLogger(config.logLevel);
  const covers = extra.covers ?? createCoverService({ config, log });
  const numbering = loadNumbering(config.numberingFile);
  const catalog = loadCatalog(config.catalogFile).map((b) => covers.decorate({ ...b, numbering: numbering.get(b.id) ?? null }));
  const db = openDb(config.dbPath);
  const repos = createRepos(db);
  // the order matters: when the preferred provider has no key, the first one below that has a key answers
  const providers = extra.providers ?? [createLocalProvider(), createGroqProvider(config), createGeminiProvider(config), createCloudflareProvider(config), createAnthropicProvider(config), createOpenAiProvider(config)];
  const byId = new Map(catalog.map((b) => [b.id, b]));
  const monitor = createMonitor();
  const owner = createOwnerService({ config, repos, log });
  const engine = createEngine({ config, repos, log, providers, monitor, getTextbook: (id) => byId.get(id) });
  const ocr = createOcrService({ config, log, providers, catalog });
  const theory = loadTheory(config.theoryDir);
  const app = createApp({ config, repos, engine, ocr, catalog, theory, covers, log, owner, monitor, ...(extra.storage ? { storage: extra.storage } : {}) });

  const maintain = (): void => {
    try {
      repos.sessions.purgeExpired();
      owner.purge();
      repos.admin.prune(2000);
      repos.errors.prune(200);
      repos.usage.purgeBefore(new Date(Date.now() - 3 * 86400_000).toISOString().slice(0, 10));
    } catch (e) {
      log.warn('maintenance failed', { err: (e as Error).message });
    }
  };
  maintain();
  const timer = setInterval(maintain, 3600_000);
  timer.unref();
  // after the start-up changes: only what happens from here on is a change that the copy does not have
  extra.storage?.attach(db);

  return {
    config, db, repos, engine, ocr, covers, app, log, owner, monitor, catalog, theory, storage: extra.storage ?? null,
    close() {
      clearInterval(timer);
      extra.storage?.close();
      app.close();
      db.close();
    },
  };
}
