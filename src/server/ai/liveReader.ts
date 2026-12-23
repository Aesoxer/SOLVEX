/**
 * Reads the model's answer while it is still being written, so that it can be shown as it appears. The model writes one
 * JSON object (see prompt.ts); the values of its strings are handed over piece by piece with the place they belong to.
 * Tolerant on purpose: this is only the preview, the finished text is read properly afterwards (parse.ts).
 */
import type { LiveUpdate } from '../../shared/live.ts';
import { StringDecoder } from './latex.ts';

// ─── reasoning ──────────────────────────────────────────────────────────────

const OPEN_TAGS = ['<think>', '<thinking>', '<reasoning>', '<|channel>thought'];
const CLOSE_TAGS = ['</think>', '</thinking>', '</reasoning>', '<channel|>'];

function firstOf(lower: string, tags: string[]): { start: number; end: number } | null {
  let best: { start: number; end: number } | null = null;
  for (const t of tags) {
    const at = lower.indexOf(t);
    if (at >= 0 && (!best || at < best.start)) best = { start: at, end: at + t.length };
  }
  return best;
}

/** How many characters at the end of the text could be the beginning of a tag. */
function partial(lower: string, tags: string[]): number {
  let keep = 0;
  for (const t of tags) {
    for (let n = Math.min(t.length - 1, lower.length); n > keep; n--) {
      if (lower.endsWith(t.slice(0, n))) {
        keep = n;
        break;
      }
    }
  }
  return keep;
}

/**
 * A chain of thought that a reasoning model leaves in its text is not part of the answer (the same idea as stripReasoning
 * in parse.ts, for a text that arrives in pieces). `restart` means: what was given before was reasoning, after all.
 */
export class ReasoningFilter {
  private buf = '';
  private inside = false;

  push(chunk: string): { text: string; restart: boolean } {
    this.buf += chunk;
    let text = '';
    let restart = false;
    for (;;) {
      const lower = this.buf.toLowerCase();
      if (this.inside) {
        const end = firstOf(lower, CLOSE_TAGS);
        if (!end) {
          this.buf = this.buf.slice(this.buf.length - partial(lower, CLOSE_TAGS));
          return { text, restart };
        }
        this.buf = this.buf.slice(end.end);
        this.inside = false;
        continue;
      }
      const open = firstOf(lower, OPEN_TAGS);
      const close = firstOf(lower, CLOSE_TAGS);
      if (open && (!close || open.start < close.start)) {
        text += this.buf.slice(0, open.start);
        this.buf = this.buf.slice(open.end);
        this.inside = true;
        continue;
      }
      if (close) {
        // only the closing tag came back: everything before it was the reasoning
        text = '';
        restart = true;
        this.buf = this.buf.slice(close.end);
        continue;
      }
      const keep = partial(lower, [...OPEN_TAGS, ...CLOSE_TAGS]);
      text += this.buf.slice(0, this.buf.length - keep);
      this.buf = this.buf.slice(this.buf.length - keep);
      return { text, restart };
    }
  }
}

// ─── the JSON ───────────────────────────────────────────────────────────────

export type JsonPath = Array<string | number>;

interface Frame {
  array: boolean;
  key: string;
  index: number;
}

/** Walks the text character by character and reports the strings (and the numbers) of the first object in it. */
export class PartialJson {
  private stack: Frame[] = [];
  private state: 'seek' | 'key' | 'colon' | 'value' | 'after' | 'string' | 'literal' | 'done' = 'seek';
  private decoder = new StringDecoder();
  private isKey = false;
  private key = '';
  private literal = '';
  private out = '';
  /** the last character of the current string was an unpaired backslash */
  private escaping = false;
  /** something of the object has been handed over: it is the answer */
  private reported = false;
  private onText: (path: JsonPath, delta: string) => void;

  constructor(onText: (path: JsonPath, delta: string) => void) {
    this.onText = onText;
  }

  private path(): JsonPath {
    return this.stack.map((f) => (f.array ? f.index : f.key));
  }

  /** the pieces of the current string that are ready go out together */
  private flush(): void {
    if (this.out && !this.isKey) this.report(this.out);
    this.out = '';
  }

  private report(text: string): void {
    this.reported = true;
    this.onText(this.path(), text);
  }

  private open(array: boolean): void {
    this.stack.push({ array, key: '', index: 0 });
    this.state = array ? 'value' : 'key';
  }

  private close(): void {
    this.stack.pop();
    // an object that had nothing in it was not the answer: keep looking ("вот {такой} ответ: {…}")
    this.state = this.stack.length ? 'after' : this.reported ? 'done' : 'seek';
  }

  private startString(isKey: boolean): void {
    this.isKey = isKey;
    this.key = '';
    this.decoder = new StringDecoder();
    this.state = 'string';
  }

  private take(text: string): void {
    if (this.isKey) this.key += text;
    else this.out += text;
  }

  private literalDone(): void {
    if (this.literal && this.literal !== 'null') this.report(this.literal);
    this.literal = '';
    this.state = 'after';
  }

  private char(c: string): void {
    if (this.state === 'string') {
      // a quote after an odd number of backslashes is part of the string
      if (c === '"' && !this.escaping) {
        this.take(this.decoder.end());
        if (this.isKey) {
          const top = this.stack[this.stack.length - 1] as Frame;
          top.key = this.key;
          this.state = 'colon';
        } else {
          this.flush();
          this.state = 'after';
        }
        return;
      }
      this.escaping = c === '\\' && !this.escaping;
      this.take(this.decoder.push(c));
      return;
    }
    if (this.state === 'literal') {
      if (!/[\s,}\]]/.test(c)) {
        this.literal += c;
        return;
      }
      this.literalDone();
    }
    if (/\s/.test(c)) return;
    switch (this.state) {
      case 'seek':
        if (c === '{') this.open(false);
        return;
      case 'key':
        if (c === '"') this.startString(true);
        else if (c === '}') this.close();
        else if (c !== ',' && !this.reported) {
          // a brace in ordinary text, not the beginning of the object
          this.stack = [];
          this.state = 'seek';
          if (c === '{') this.open(false);
        }
        return;
      case 'colon':
        if (c === ':') this.state = 'value';
        return;
      case 'value':
        if (c === '"') this.startString(false);
        else if (c === '{') this.open(false);
        else if (c === '[') this.open(true);
        else if (c === ']' || c === '}') this.close();
        else {
          this.literal = c;
          this.state = 'literal';
        }
        return;
      case 'after': {
        const top = this.stack[this.stack.length - 1] as Frame;
        if (c === ',') {
          if (top.array) {
            top.index++;
            this.state = 'value';
          } else this.state = 'key';
        } else if (c === '}' || c === ']') this.close();
        return;
      }
      default:
    }
  }

  write(chunk: string): void {
    for (const c of chunk) this.char(c);
    if (this.state === 'string') this.flush();
  }
}

// ─── what the app is shown ──────────────────────────────────────────────────

/** the same limits the finished answer has (parse.ts) */
const LIMIT: Record<LiveUpdate['f'], number> = { answer: 300, kind: 40, title: 80, body: 8000 };

/**
 * One attempt of one request: raw text in, updates for the answer and the variants out. After a retry a new reader is made.
 * `restart`: what was shown so far was not the answer (a chain of thought), take it back.
 */
export function createLiveReader(emit: (u: LiveUpdate) => void, restart: () => void): (chunk: string) => void {
  const reasoning = new ReasoningFilter();
  let sizes = new Map<string, number>();
  let paragraphs = new Map<number, number>();
  const send = (u: LiveUpdate): void => {
    const key = u.f === 'answer' ? 'answer' : `${u.f}:${u.i}`;
    const used = sizes.get(key) ?? 0;
    const a = u.a.slice(0, Math.max(0, LIMIT[u.f] - used));
    if (!a) return;
    sizes.set(key, used + a.length);
    emit({ ...u, a });
  };
  const onText = (path: JsonPath, delta: string): void => {
    if (path.length === 1 && path[0] === 'answer') return send({ f: 'answer', a: delta });
    const [list, i, field, part] = path;
    if (list !== 'variants' || typeof i !== 'number' || i > 7) return;
    if (field === 'kind' || field === 'title') return send({ f: field, i, a: delta });
    if (field !== 'body') return;
    // a body written as a list of paragraphs
    if (typeof part === 'number' && part > (paragraphs.get(i) ?? 0)) {
      paragraphs.set(i, part);
      send({ f: 'body', i, a: '\n\n' });
    }
    send({ f: 'body', i, a: delta });
  };
  let json = new PartialJson(onText);
  return (chunk) => {
    const r = reasoning.push(chunk);
    if (r.restart) {
      sizes = new Map();
      paragraphs = new Map();
      json = new PartialJson(onText);
      restart();
    }
    if (r.text) json.write(r.text);
  };
}
