import { spawn, spawnSync } from 'node:child_process';
import { subjectById } from '../../shared/subjects.ts';
import { foldCase } from '../../shared/normalize.ts';
import type { OcrResult, SubjectId, Textbook } from '../../shared/types.ts';
import type { Config } from '../config.ts';
import { ApiError } from '../http.ts';
import type { Logger } from '../logger.ts';
import type { AiProvider, RawOcr } from './types.ts';
import { ProviderError } from './types.ts';

export type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

/** The file type is decided by its bytes, never by the name or the declared type. */
export function sniffImage(b: Buffer): ImageMime | null {
  if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

// ─── Tesseract output ───────────────────────────────────────────────────────

export interface TsvResult {
  /** lines grouped into paragraphs */
  paragraphs: string[][];
  /** mean word confidence 0…100, or null when no words were found */
  meanConfidence: number | null;
  words: number;
}

export function parseTsv(tsv: string): TsvResult {
  const paragraphs: string[][] = [];
  let curLine = '';
  let curPar = '';
  let lastPushedPar = '';
  let words: string[] = [];
  let confSum = 0;
  let count = 0;
  const push = (): void => {
    if (words.length === 0) return;
    if (paragraphs.length === 0 || curPar !== lastPushedPar) {
      paragraphs.push([]);
      lastPushedPar = curPar;
    }
    (paragraphs[paragraphs.length - 1] as string[]).push(words.join(' '));
    words = [];
  };
  for (const row of tsv.split('\n')) {
    const f = row.split('\t');
    if (f.length < 12 || f[0] !== '5') continue; // level 5 = word
    const text = (f[11] ?? '').trim();
    const conf = Number(f[10]);
    if (!text || !Number.isFinite(conf) || conf < 0) continue;
    const par = `${f[2]}-${f[3]}`;
    const line = `${par}-${f[4]}`;
    if (line !== curLine) {
      push();
      curLine = line;
      curPar = par;
    }
    words.push(text);
    confSum += conf;
    count++;
  }
  push();
  return { paragraphs, meanConfidence: count ? confSum / count : null, words: count };
}

const LIST_START = /^(\d{1,3}[.)]|[а-яa-z]\)|[-–—•*])\s/iu;

/** Joins wrapped lines, repairs hyphenation, removes line noise. */
export function cleanOcrText(paragraphs: string[][]): string {
  const out: string[] = [];
  for (const lines of paragraphs) {
    let cur = '';
    for (const raw of lines) {
      const line = raw.replace(/[|_]{2,}/g, ' ').replace(/\s+/g, ' ').trim();
      if (!line || /^[|_\\/.\-–—~`'"]{1,3}$/.test(line)) continue;
      if (!cur) cur = line;
      else if (LIST_START.test(line)) {
        out.push(cur);
        cur = line;
      } else if (/[\p{L}]-$/u.test(cur) && /^\p{Ll}/u.test(line)) cur = cur.slice(0, -1) + line;
      else cur += ` ${line}`;
    }
    if (cur) out.push(cur);
  }
  return out.join('\n').replace(/[‘’`´]/g, "'").replace(/[“”«»]/g, '"').trim();
}

// ─── What the text tells us ─────────────────────────────────────────────────

const NUM = String.raw`(\d{1,4}(?:[.\-]\d{1,3})?[а-яa-z]?)`;
const NUMBER_PATTERNS: RegExp[] = [
  new RegExp(String.raw`^\s*(?:№|N[oо°]?\.?|#)\s*${NUM}\s*[.):]?\s*`, 'iu'),
  new RegExp(String.raw`^\s*(?:упражнени[ея]|упр\.?|задани[ея]|задача|номер)\s*${NUM}\s*[.):]?\s*`, 'iu'),
  new RegExp(String.raw`^\s*(\d{1,4}(?:\.\d{1,3})?)[.)]\s+(?=\p{L})`, 'u'),
];

/** "123. Решите уравнение…" → { number: "123", text: "Решите уравнение…" } */
export function splitExerciseNumber(text: string): { number: string | null; text: string } {
  for (const re of NUMBER_PATTERNS) {
    const m = re.exec(text);
    if (m?.[1]) {
      const rest = text.slice(m[0].length).trim();
      if (rest.length >= 2) return { number: m[1].toLowerCase(), text: rest };
    }
  }
  return { number: null, text };
}

const SUBJECT_HINTS: Array<[SubjectId, RegExp]> = [
  ['geometry', /треугольник|окружност|параллелограмм|трапеци|гипотенуз|биссектрис|периметр|площадь фигур|радиус|диагонал|перпендикуляр|вписанн/giu],
  ['algebra', /уравнени|неравенств|функци|многочлен|корн[ие]|квадратн|дискриминант|одночлен|систему|прогресси|x\s*[²^]|х\s*[²^]/giu],
  ['math', /вычислите|значени[ея] выражения|столбиком|дроб|сравните|запишите цифрами|порядок действий/giu],
  ['russian', /вставьте|орфограмм|подчеркните|падеж|спишите|разберите|части речи|синтаксическ|морфологическ|склонени|спряжени|ударени|безударн|правописани|предложени[ея]/giu],
  ['physics', /скорост|ускорени|сил[аы] тока|напряжени|сопротивлени|плотност|давлени|мощност|джоул|ньютон|кинетическ|потенциальн/giu],
  ['chemistry', /реакци|молекул|оксид|кислот|валентност|\bмоль\b|электролит|щёлочь|щелочь|уравняйте|[A-Z][a-z]?\d?(?:\([A-Z]|[A-Z])/gu],
  ['biology', /клетк|организм|фотосинтез|ткан[ьи]|органоид|хромосом|экосистем|растени/giu],
  ['history', /век[аеу]?\b|войн[аыуе]|император|\bцарь\b|восстани|битв[аы]|княз[ьюя]|революци|реформ[аы]|договор/giu],
  ['geography', /материк|широт|долгот|климат|рек[аи]\b|население|рельеф|океан|природная зона|масштаб/giu],
  ['literature', /стихотворени|произведени|\bгерой|\bавтор|повесть|роман\b|басня|поэма|лирическ/giu],
  ['social', /обществ|конституци|экономик|гражданин|социальн/giu],
  ['informatics', /алгоритм|двоичн|\bбайт|программ|информаци|компьютер|исполнитель|таблиц[аы] истинности/giu],
];

/** A weak hint from keywords: the person can always change it. */
export function guessSubject(text: string): SubjectId | null {
  const letters = text.replace(/[^\p{L}]/gu, '');
  const latin = (letters.match(/[A-Za-z]/g) ?? []).length;
  if (letters.length >= 12 && latin / letters.length > 0.7) return 'english';
  const t = foldCase(text);
  let best: SubjectId | null = null;
  let bestScore = 0;
  for (const [id, re] of SUBJECT_HINTS) {
    const hits = (id === 'chemistry' ? text : t).match(re)?.length ?? 0;
    if (hits > bestScore) {
      best = id;
      bestScore = hits;
    }
  }
  if (!best && /[0-9a-zx][\s]*[+\-−×÷*/=<>^][\s]*[0-9a-zx(]/i.test(text) && !/\p{L}{4,}/u.test(text.replace(/[xyzабв]/gi, ''))) return /[xyz]/i.test(text) ? 'algebra' : 'math';
  return best;
}

export function guessGrade(text: string): number | null {
  const m = /(?<![\d.])(\d{1,2})\s*[-–]?\s*(?:класс|кл\.)/iu.exec(text);
  const g = m ? Number(m[1]) : NaN;
  return Number.isInteger(g) && g >= 1 && g <= 11 ? g : null;
}

/** Looks for a textbook author's surname in the recognised text (e.g. a page footer). Returns a search phrase, not a fact. */
export function guessTextbook(text: string, books: readonly Textbook[], subject: SubjectId | null): string | null {
  const t = foldCase(text);
  const hits = new Map<string, { book: Textbook; surname: string }>();
  for (const b of books) {
    if (subject && b.subject !== subject) continue;
    for (const a of b.authors) {
      const surname = foldCase(a.split(' ')[0] ?? '');
      if (surname.length < 5) continue;
      if (new RegExp(`(?<![\\p{L}])${surname}(?![\\p{L}])`, 'u').test(t)) hits.set(b.id, { book: b, surname: a.split(' ')[0] as string });
    }
  }
  const first = [...hits.values()][0];
  if (!first) return null;
  const surnames = new Set([...hits.values()].map((h) => h.surname));
  return surnames.size === 1 ? `${first.surname} ${subjectById(first.book.subject).name}` : null;
}

const FORMULA_RE = /[=+^√<>]|[a-zх]\s*[²³]|\d\s*[a-zх]\b|\d\/\d|sqrt/iu;

// ─── Service ────────────────────────────────────────────────────────────────

export interface OcrRequest {
  image: Buffer;
  mime: ImageMime;
  engine: 'auto' | 'tesseract' | 'vision';
  provider: string | null;
  model: string | null;
  subjectHint: SubjectId | null;
}

export interface OcrService {
  tesseract(): { available: boolean; reason: string | null };
  /** true when some engine can read photos right now */
  available(): boolean;
  run(req: OcrRequest): Promise<OcrResult>;
}

export interface OcrDeps {
  config: Config;
  log: Logger;
  providers: AiProvider[];
  catalog: readonly Textbook[];
}

function runTesseract(bin: string, image: Buffer, psm: number, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['stdin', 'stdout', '-l', 'rus+eng', '--psm', String(psm), 'tsv'], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, OMP_THREAD_LIMIT: '1' } });
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const done = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      done(() => reject(new ProviderError('timeout', 'Распознавание заняло слишком много времени')));
    }, timeoutMs);
    child.stdout.on('data', (d: Buffer) => {
      size += d.length;
      if (size > 4_000_000) child.kill('SIGKILL');
      else chunks.push(d);
    });
    child.stderr.on('data', () => undefined);
    child.on('error', () => done(() => reject(new ProviderError('unavailable', 'Tesseract не найден или не запускается'))));
    child.on('close', (code) => done(() => (code === 0 ? resolve(Buffer.concat(chunks).toString('utf8')) : reject(new ProviderError('upstream', 'Tesseract не смог прочитать это изображение')))));
    child.stdin.on('error', () => undefined);
    child.stdin.end(image);
  });
}

export function createOcrService(deps: OcrDeps): OcrService {
  const { config, log } = deps;
  let tess: { available: boolean; reason: string | null } | undefined;
  let running = 0;
  const waiting: Array<() => void> = [];
  const MAX_PARALLEL = 2;
  const MAX_QUEUE = 6;

  function probe(): { available: boolean; reason: string | null } {
    if (tess) return tess;
    const r = spawnSync(config.ai.tesseractPath, ['--list-langs'], { encoding: 'utf8', timeout: 8000 });
    if (r.error || r.status !== 0) tess = { available: false, reason: 'Tesseract не установлен на сервере' };
    else {
      const langs = `${r.stdout}\n${r.stderr}`.split('\n').map((l) => l.trim());
      const missing = ['rus', 'eng'].filter((l) => !langs.includes(l));
      tess = missing.length ? { available: false, reason: `Для Tesseract не хватает языковых данных: ${missing.join(', ')}` } : { available: true, reason: null };
    }
    return tess;
  }

  const visionProviders = (id: string | null): AiProvider[] =>
    deps.providers.filter((p) => p.ocr && p.info().available && p.info().capabilities.vision && (!id || p.id === id));

  async function slot<T>(fn: () => Promise<T>): Promise<T> {
    if (running >= MAX_PARALLEL) {
      if (waiting.length >= MAX_QUEUE) throw new ApiError(429, 'rate_limited', 'Сервер сейчас распознаёт много фото. Повторите через несколько секунд.', { retryAfterSec: 10 });
      await new Promise<void>((ok) => waiting.push(ok));
    } else running++;
    try {
      return await fn();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  }

  async function viaTesseract(image: Buffer): Promise<{ raw: RawOcr; mean: number | null }> {
    const bin = config.ai.tesseractPath;
    const timeout = Math.min(config.ai.timeoutMs, 45000);
    return slot(async () => {
      let best = parseTsv(await runTesseract(bin, image, 6, timeout));
      if ((best.meanConfidence ?? 0) < 60) {
        try {
          const alt = parseTsv(await runTesseract(bin, image, 3, timeout));
          if ((alt.meanConfidence ?? 0) > (best.meanConfidence ?? 0)) best = alt;
        } catch (e) {
          log.debug('tesseract second pass failed', { err: (e as Error).message });
        }
      }
      const text = cleanOcrText(best.paragraphs);
      const mean = best.meanConfidence;
      const confidence: RawOcr['confidence'] = mean === null ? 'low' : mean >= 80 ? 'high' : mean >= 60 ? 'medium' : 'low';
      return { mean, raw: { text, exerciseNumber: null, subject: null, grade: null, textbookHint: null, hasFormulas: false, confidence, warnings: [], model: null } };
    });
  }

  async function viaVision(p: AiProvider, req: OcrRequest): Promise<RawOcr> {
    if (!p.ocr) throw new ProviderError('unsupported', 'Этот провайдер не умеет читать изображения');
    return p.ocr({ image: req.image, mime: req.mime, model: req.model, subjectHint: req.subjectHint }, AbortSignal.timeout(config.ai.timeoutMs));
  }

  function mapError(e: unknown, who: string): never {
    if (e instanceof ApiError) throw e;
    if (e instanceof ProviderError) {
      log.warn('ocr error', { engine: who, kind: e.kind });
      if (e.kind === 'timeout') throw new ApiError(504, 'ai_failed', 'Распознавание заняло слишком много времени. Попробуйте фото поменьше.');
      if (e.kind === 'auth') throw new ApiError(502, 'ai_unavailable', 'ИИ-провайдер отклонил ключ сервера. Сообщите администратору.');
      if (e.kind === 'rate') throw new ApiError(429, 'rate_limited', 'ИИ-провайдер перегружен. Попробуйте через минуту.', { retryAfterSec: 30 });
      if (e.kind === 'quota') throw new ApiError(429, 'quota_exceeded', 'Дневной бесплатный лимит ИИ-провайдера исчерпан и обновится позже. Текст задания можно ввести вручную.');
      if (e.kind === 'unsupported') throw new ApiError(422, 'unsupported_task', e.message);
      throw new ApiError(e.kind === 'unavailable' ? 503 : 502, e.kind === 'unavailable' ? 'ai_unavailable' : 'ai_failed', e.message);
    }
    throw e;
  }

  function finish(raw: RawOcr, engineName: string, warnings: string[], subjectHint: SubjectId | null): OcrResult {
    const split = raw.exerciseNumber ? { number: raw.exerciseNumber, text: raw.text } : splitExerciseNumber(raw.text);
    const text = split.text.trim();
    if (text.length < 2) throw new ApiError(422, 'unsupported_task', 'На фото не удалось найти текст. Сфотографируйте задание ближе и при хорошем освещении.');
    const subject = raw.subject ?? subjectHint ?? guessSubject(text);
    const grade = raw.grade ?? guessGrade(text);
    const all = [...raw.warnings, ...warnings];
    const hasFormulas = raw.hasFormulas || FORMULA_RE.test(text);
    if (raw.confidence === 'low') all.push('Текст распознан плохо: обязательно проверьте и поправьте его перед решением.');
    if (engineName === 'tesseract' && hasFormulas) all.push('Формулы, степени и дроби распознаются хуже обычного текста: проверьте знаки и числа.');
    return {
      text,
      exerciseNumber: split.number,
      subject,
      grade,
      textbookHint: guessTextbook(`${raw.text}\n${text}`, deps.catalog, subject),
      hasFormulas,
      confidence: raw.confidence,
      warnings: [...new Set(all)].slice(0, 6),
      provider: engineName,
      model: raw.model,
    };
  }

  return {
    tesseract: probe,
    available: () => probe().available || visionProviders(null).length > 0,
    async run(req: OcrRequest): Promise<OcrResult> {
      const kind = sniffImage(req.image);
      if (!kind) throw new ApiError(415, 'unsupported_media', 'Это не похоже на фото в формате JPEG, PNG или WebP.');
      if (req.image.length > config.limits.maxImageBytes) throw new ApiError(413, 'payload_too_large', `Фото больше ${Math.round(config.limits.maxImageBytes / 1_000_000)} МБ. Уменьшите его или обрежьте.`);
      const r: OcrRequest = { ...req, mime: kind };
      const t = probe();
      const vision = visionProviders(req.provider);

      if (req.engine === 'tesseract' || (req.engine === 'auto' && t.available)) {
        if (!t.available) throw new ApiError(503, 'ai_unavailable', `${t.reason ?? 'Tesseract недоступен'}. Выберите распознавание через ИИ или введите текст вручную.`);
        let out: { raw: RawOcr; mean: number | null };
        try {
          out = await viaTesseract(r.image);
        } catch (e) {
          mapError(e, 'tesseract');
        }
        if (req.engine === 'auto' && out.raw.confidence === 'low' && vision[0]) {
          try {
            const better = await viaVision(vision[0], r);
            return finish(better, vision[0].id, ['Tesseract распознал фото плохо, текст прочитан ИИ-моделью: проверьте его.'], req.subjectHint);
          } catch (e) {
            log.warn('ocr vision retry failed', { kind: e instanceof ProviderError ? e.kind : 'other' });
          }
        }
        return finish(out.raw, 'tesseract', [], req.subjectHint);
      }

      const p = vision[0];
      if (!p) {
        const why = req.engine === 'vision' ? 'Ни один подключённый ИИ-провайдер не умеет читать изображения' : t.reason ?? 'Распознавание фото не настроено';
        throw new ApiError(503, 'ai_unavailable', `${why}. Введите текст задания вручную.`);
      }
      try {
        return finish(await viaVision(p, r), p.id, [], req.subjectHint);
      } catch (e) {
        mapError(e, p.id);
      }
    },
  };
}
