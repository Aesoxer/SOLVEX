/**
 * LaTeX inside JSON. A model that forgets to double a backslash writes "\frac" or "\times" in a string: JSON reads that as
 * a form feed followed by "rac", or a tab followed by "imes", and the formula is silently broken; "\sqrt" is not valid
 * JSON at all. Before the text is read as JSON, such backslashes are doubled. An escape that means what it says ("\n"
 * before an ordinary word, "\"", "\\") is left alone.
 */

/** LaTeX commands that begin with a letter JSON would take as an escape of its own. */
const COMMANDS = new Set([
  'backslash', 'bar', 'because', 'begin', 'beta', 'bf', 'big', 'bigcap', 'bigcup', 'bigl', 'bigr', 'binom', 'bmod', 'boldsymbol', 'bot', 'boxed', 'bullet',
  'flat', 'forall', 'frac', 'frown',
  'nabla', 'natural', 'ne', 'neg', 'neq', 'ngeq', 'ngtr', 'nleq', 'nless', 'nmid', 'not', 'notin', 'nparallel', 'nsubseteq', 'nu',
  'rangle', 'rbrace', 'rbrack', 'rceil', 'rfloor', 'rho', 'right', 'rightarrow', 'rm', 'rvert',
  'tan', 'tanh', 'tau', 'tbinom', 'text', 'textbf', 'textit', 'textrm', 'tfrac', 'tg', 'therefore', 'theta', 'thickapprox', 'tilde', 'times', 'to', 'triangle', 'triangleq',
]);
const PREFIXES = new Set([...COMMANDS].flatMap((c) => Array.from({ length: c.length }, (_, i) => c.slice(0, i + 1))));
const ESCAPED: Record<string, string> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
const CONTROL: Record<string, string> = { '\n': '\\n', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\f': '\\f' };

/**
 * Decodes the inside of one JSON string piece by piece, with the same rule. `push` returns what is now certain: an escape
 * that is not finished yet is held back.
 */
export class StringDecoder {
  private pending = '';

  push(ch: string): string {
    const p = this.pending;
    if (p === '') {
      if (ch !== '\\') return ch;
      this.pending = '\\';
      return '';
    }
    if (p === '\\') {
      if (ch === 'u' || ch in ESCAPED) {
        this.pending = `\\${ch}`;
        return '';
      }
      this.pending = '';
      return ch === '"' || ch === '\\' || ch === '/' ? ch : `\\${ch}`; // an escape JSON does not have: LaTeX, kept as written
    }
    if (p.startsWith('\\u')) {
      if (/^[0-9a-fA-F]$/.test(ch)) {
        this.pending += ch;
        if (this.pending.length < 6) return '';
        const code = parseInt(this.pending.slice(2), 16);
        this.pending = '';
        return String.fromCharCode(code);
      }
      this.pending = '';
      return p + this.push(ch); // "\underline" and the like
    }
    const word = p.slice(1);
    if (/^[a-zA-Z]$/.test(ch) && PREFIXES.has(word + ch)) {
      this.pending += ch;
      return '';
    }
    this.pending = '';
    const command = COMMANDS.has(word) && !/^[a-zA-Z]$/.test(ch);
    const decided = command ? `\\${word}` : (ESCAPED[word[0] as string] as string) + word.slice(1);
    return decided + this.push(ch);
  }

  /** the string is over: whatever is still held back is decided now */
  end(): string {
    const p = this.pending;
    this.pending = '';
    if (p === '' || p === '\\') return p;
    if (p.startsWith('\\u')) return p;
    const word = p.slice(1);
    return COMMANDS.has(word) ? p : (ESCAPED[word[0] as string] as string) + word.slice(1);
  }
}

/** The same rule for a whole JSON text: only the insides of its strings are touched, and raw line breaks in them are escaped. */
export function repairJson(json: string): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < json.length; i++) {
    const c = json[i] as string;
    if (!inString) {
      out += c;
      if (c === '"') inString = true;
      continue;
    }
    if (c === '"') {
      out += c;
      inString = false;
      continue;
    }
    if (c < ' ') {
      out += CONTROL[c] ?? `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;
      continue;
    }
    if (c !== '\\') {
      out += c;
      continue;
    }
    const next = json[i + 1] ?? '';
    if (next === '"' || next === '\\' || next === '/') {
      out += c + next;
      i++;
    } else if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(json.slice(i + 2, i + 6))) {
      out += json.slice(i, i + 6);
      i += 5;
    } else if (next in ESCAPED) {
      // only a whole word counts: "\to" is a command, the beginning of "\topology" is not
      if (COMMANDS.has(/^[a-zA-Z]+/.exec(json.slice(i + 1, i + 14))?.[0] ?? '')) {
        out += '\\\\'; // the word follows as ordinary characters
      } else {
        out += c + next;
        i++;
      }
    } else out += '\\\\'; // not an escape at all: a LaTeX backslash
  }
  return out;
}
