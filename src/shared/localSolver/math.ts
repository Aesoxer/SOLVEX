/**
 * Exact arithmetic core of the built-in solver: rational numbers (BigInt), expression parser,
 * evaluation, polynomials in one variable and TeX output. Pure code, no I/O.
 */

export type MathErrorCode = 'div0' | 'big' | 'syntax' | 'unsupported';

export class MathError extends Error {
  code: MathErrorCode;
  constructor(message: string, code: MathErrorCode = 'syntax') {
    super(message);
    this.name = 'MathError';
    this.code = code;
  }
}

// ─── Rational numbers ───────────────────────────────────────────────────────

export interface Q {
  n: bigint;
  d: bigint;
}

const abs = (a: bigint): bigint => (a < 0n ? -a : a);
export function gcd(a: bigint, b: bigint): bigint {
  a = abs(a);
  b = abs(b);
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}
const LIMIT = 10n ** 300n;

export function q(n: bigint | number, d: bigint | number = 1n): Q {
  let N = BigInt(n);
  let D = BigInt(d);
  if (D === 0n) throw new MathError('Деление на ноль', 'div0');
  if (D < 0n) {
    N = -N;
    D = -D;
  }
  const g = gcd(N, D);
  if (g > 1n) {
    N /= g;
    D /= g;
  }
  if (abs(N) > LIMIT || D > LIMIT) throw new MathError('Числа слишком большие', 'big');
  return { n: N, d: D };
}
export const ZERO: Q = q(0);
export const ONE: Q = q(1);

export const add = (a: Q, b: Q): Q => q(a.n * b.d + b.n * a.d, a.d * b.d);
export const sub = (a: Q, b: Q): Q => q(a.n * b.d - b.n * a.d, a.d * b.d);
export const mul = (a: Q, b: Q): Q => q(a.n * b.n, a.d * b.d);
export const div = (a: Q, b: Q): Q => {
  if (b.n === 0n) throw new MathError('Деление на ноль', 'div0');
  return q(a.n * b.d, a.d * b.n);
};
export const neg = (a: Q): Q => ({ n: -a.n, d: a.d });
export const isZero = (a: Q): boolean => a.n === 0n;
export const isInt = (a: Q): boolean => a.d === 1n;
export const eq = (a: Q, b: Q): boolean => a.n === b.n && a.d === b.d;
export const sign = (a: Q): -1 | 0 | 1 => (a.n > 0n ? 1 : a.n < 0n ? -1 : 0);
export const cmp = (a: Q, b: Q): -1 | 0 | 1 => {
  const l = a.n * b.d;
  const r = b.n * a.d;
  return l < r ? -1 : l > r ? 1 : 0;
};
export const absQ = (a: Q): Q => (a.n < 0n ? neg(a) : a);
export const toNumber = (a: Q): number => Number(a.n) / Number(a.d);

export function pow(a: Q, e: number): Q {
  if (!Number.isInteger(e) || Math.abs(e) > 400) throw new MathError('Степень слишком большая', 'big');
  if (e === 0) return ONE;
  if (e < 0) return pow(div(ONE, a), -e);
  let r = ONE;
  for (let i = 0; i < e; i++) r = mul(r, a);
  return r;
}

export function parseDecimal(text: string): Q {
  const [int, frac = ''] = text.split('.');
  return q(BigInt((int || '0') + frac), 10n ** BigInt(frac.length));
}

/** Exact square root of a non-negative rational, or null when it is irrational. */
export function sqrtExact(a: Q): Q | null {
  if (a.n < 0n) return null;
  const rn = isqrt(a.n);
  const rd = isqrt(a.d);
  return rn * rn === a.n && rd * rd === a.d ? q(rn, rd) : null;
}
export function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = BigInt(Math.floor(Math.sqrt(Number(n))));
  while (x * x > n) x--;
  while ((x + 1n) * (x + 1n) <= n) x++;
  return x;
}
/** √n = k·√m with m square-free (n is a positive integer). */
export function simplifyRoot(n: bigint): { k: bigint; m: bigint } {
  let k = 1n;
  let m = n;
  for (let p = 2n; p * p <= m && p < 100000n; p++) {
    while (m % (p * p) === 0n) {
      m /= p * p;
      k *= p;
    }
  }
  return { k, m };
}

// ─── Formatting ─────────────────────────────────────────────────────────────

/** "1,75" for rationals with a finite decimal expansion, otherwise null. */
export function terminatingDecimal(a: Q, maxDigits = 12): string | null {
  let d = a.d;
  let twos = 0;
  let fives = 0;
  while (d % 2n === 0n) {
    d /= 2n;
    twos++;
  }
  while (d % 5n === 0n) {
    d /= 5n;
    fives++;
  }
  if (d !== 1n) return null;
  const k = Math.max(twos, fives);
  if (k > maxDigits) return null;
  const scaled = (abs(a.n) * 10n ** BigInt(k)) / a.d;
  const s = scaled.toString().padStart(k + 1, '0');
  const int = s.slice(0, s.length - k);
  const frac = s.slice(s.length - k);
  return (a.n < 0n ? '−' : '') + int + (k > 0 ? ',' + frac : '');
}

/** Plain-text form: "−7/4". */
export function fmtText(a: Q): string {
  return isInt(a) ? (a.n < 0n ? `−${abs(a.n)}` : `${a.n}`) : `${a.n < 0n ? '−' : ''}${abs(a.n)}/${a.d}`;
}

/** Answer text with the other notations: "7/4 = 1 3/4 = 1,75". */
export function fmtAnswer(a: Q): string {
  if (isInt(a)) return fmtText(a);
  const parts = [fmtText(a)];
  const whole = abs(a.n) / a.d;
  if (whole > 0n) parts.push(`${a.n < 0n ? '−' : ''}${whole} ${abs(a.n) % a.d}/${a.d}`);
  const dec = terminatingDecimal(a);
  if (dec) parts.push(dec);
  return parts.join(' = ');
}

export function fmtTex(a: Q, decimal = false): string {
  if (isInt(a)) return a.n.toString();
  if (decimal) {
    const t = terminatingDecimal(a);
    if (t) return t.replace('−', '-').replace(',', '{,}');
  }
  return `${a.n < 0n ? '-' : ''}\\frac{${abs(a.n)}}{${a.d}}`;
}

// ─── Normalising text typed by a student ────────────────────────────────────

const CMD =
  /^(?:реши(?:те)?|решить|вычисли(?:те)?|вычислить|найди(?:те)?|найти|упрости(?:те)?|упростить|выполни(?:те)?|выполнить|посчитай(?:те)?|сосчитай(?:те)?|определи(?:те)?|значени[ея]\s+выражения|значение|корни\s+уравнения|корень\s+уравнения|уравнени[ея]|выражени[ея]|неравенств[оа]|примеры?|действия)(?!\p{L})[\s:,.]*/iu;

/** Removes "№ 12.", "1)" and wording such as "Решите уравнение:" in front of the maths. */
export function stripLead(input: string): string {
  let s = input
    .replace(/^\s*(?:№|номер)\s*[\d.]+[а-яa-z]?\s*[.):]?\s*/iu, '')
    .replace(/^\s*(?:\d{1,3}|[а-я])\)\s+/iu, '');
  let removed = false;
  for (let i = 0; i < 6; i++) {
    const m = CMD.exec(s);
    if (!m) break;
    s = s.slice(m[0].length);
    removed = true;
  }
  if (removed) s = s.replace(/^[\s:.\-–—)]+/u, '');
  return s.trim();
}

/** "…= 14. Выполните проверку." / "… и проверьте ответ": the built-in solution always contains a check, so the clause is dropped. */
const TAIL_CHECK = /(?:[.;,]\s*|\s+)(?:и\s+)?(?:(?:выполните|сделайте|проведите|произведите|осуществите)\s+проверку|проверьте\s+(?:ответ|решение|корни?|результат))[^.;]*\.?\s*$/iu;

export function stripTail(input: string): string {
  return input.replace(TAIL_CHECK, '');
}

export interface Normalized {
  text: string;
  decimalMode: boolean;
}

/** Strips the task wording ("Решите уравнение:") and unifies symbols. Returns null when the rest is not maths. */
export function normalizeMathText(raw: string): Normalized | null {
  let s = raw.replace(/\r/g, '\n').trim();
  if (s.split('\n').filter((l) => l.trim()).length > 1) return null;
  const decimalMode = /\d[.,]\d/.test(s);
  s = stripTail(stripLead(s)).replace(/[\s.;]+$/u, '').trim();
  if (!s) return null;
  s = s
    .toLowerCase()
    .replace(/х/g, 'x')
    .replace(/[×·∙⋅]/g, '*')
    .replace(/[−–—]/g, '-')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/[[{]/g, '(')
    .replace(/[\]}]/g, ')')
    .replace(/(?<=\d),(?=\d)/g, '.')
    .replace(/[:÷]/g, '÷');
  if (!/^[0-9a-z+\-*/÷^=<>().\s]+$/.test(s)) return null;
  // mixed numbers: "2 3/4" → (2+3/4)
  s = s.replace(/(?<![\d.])(\d+)\s+(\d+)\s*\/\s*(\d+)(?![\d.])/g, '($1+$2/$3)');
  return { text: s, decimalMode };
}

// ─── Tokens and AST ─────────────────────────────────────────────────────────

export type RelOp = '=' | '<' | '>' | '<=' | '>=';

type Tok =
  | { t: 'num'; v: Q; src: string }
  | { t: 'var'; name: string }
  | { t: 'op'; op: '+' | '-' | '*' | '/' | '^'; implicit?: boolean; colon?: boolean; frac?: boolean }
  | { t: 'lp' }
  | { t: 'rp' }
  | { t: 'rel'; op: RelOp };

export type Ast =
  | { k: 'num'; v: Q; src: string }
  | { k: 'var'; name: string }
  | { k: 'neg'; x: Ast }
  | { k: 'paren'; x: Ast }
  | { k: 'bin'; op: '+' | '-' | '*' | '/' | '^'; l: Ast; r: Ast; implicit?: boolean; colon?: boolean; frac?: boolean };

export function tokenize(s: string): Tok[] {
  const raw: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i] as string;
    if (c === ' ' || c === '\t' || c === '\n') {
      i++;
    } else if (/[0-9.]/.test(c)) {
      const m = /^(\d+(?:\.\d+)?|\.\d+)/.exec(s.slice(i));
      if (!m) throw new MathError(`Не удалось прочитать число рядом с «${s.slice(i, i + 6)}»`);
      raw.push({ t: 'num', v: parseDecimal(m[1] as string), src: m[1] as string });
      i += (m[1] as string).length;
    } else if (/[a-z]/.test(c)) {
      raw.push({ t: 'var', name: c });
      i++;
    } else if (c === '÷') {
      raw.push({ t: 'op', op: '/', colon: true });
      i++;
    } else if ('+-*/^'.includes(c)) {
      raw.push({ t: 'op', op: c as '+' | '-' | '*' | '/' | '^' });
      i++;
    } else if (c === '(') {
      raw.push({ t: 'lp' });
      i++;
    } else if (c === ')') {
      raw.push({ t: 'rp' });
      i++;
    } else if (c === '=' || c === '<' || c === '>') {
      if (s[i + 1] === '=') {
        raw.push({ t: 'rel', op: c === '=' ? '=' : (`${c}=` as RelOp) });
        i += 2;
      } else {
        raw.push({ t: 'rel', op: c as RelOp });
        i++;
      }
    } else {
      throw new MathError(`Неизвестный символ «${c}»`);
    }
  }
  const out: Tok[] = [];
  for (const tk of raw) {
    const prev = out[out.length - 1];
    if (prev && (prev.t === 'num' || prev.t === 'var' || prev.t === 'rp') && (tk.t === 'var' || tk.t === 'lp')) {
      out.push({ t: 'op', op: '*', implicit: true });
    }
    out.push(tk);
  }
  // "3/4" between two integer literals is a fraction (binds tighter than ÷ and ·), unless it sits in an exponent
  const isInt = (t: Tok | undefined): boolean => !!t && t.t === 'num' && !t.src.includes('.');
  out.forEach((t, idx) => {
    if (t.t !== 'op' || t.op !== '/' || t.colon) return;
    const before = out[idx - 2];
    const after = out[idx + 2];
    if (isInt(out[idx - 1]) && isInt(out[idx + 1]) && !(before && before.t === 'op' && before.op === '^') && !(after && after.t === 'op' && after.op === '^')) t.frac = true;
  });
  return out;
}

export function parseAst(tokens: Tok[]): Ast {
  let i = 0;
  const syntax = (m: string) => new MathError(m, 'syntax');
  function expr(): Ast {
    let l = term();
    for (;;) {
      const t = tokens[i];
      if (t && t.t === 'op' && (t.op === '+' || t.op === '-')) {
        i++;
        l = { k: 'bin', op: t.op, l, r: term() };
      } else return l;
    }
  }
  function term(): Ast {
    let l = unary();
    for (;;) {
      const t = tokens[i];
      if (t && t.t === 'op' && (t.op === '*' || t.op === '/')) {
        i++;
        const node: Ast = { k: 'bin', op: t.op, l, r: unary() };
        if (t.implicit) node.implicit = true;
        if (t.colon) node.colon = true;
        l = node;
      } else return l;
    }
  }
  function unary(): Ast {
    const t = tokens[i];
    if (t && t.t === 'op' && (t.op === '-' || t.op === '+')) {
      i++;
      const x = unary();
      return t.op === '-' ? { k: 'neg', x } : x;
    }
    return power();
  }
  function power(): Ast {
    const base = atom();
    const t = tokens[i];
    if (t && t.t === 'op' && t.op === '^') {
      i++;
      return { k: 'bin', op: '^', l: base, r: unary() };
    }
    return base;
  }
  function atom(): Ast {
    const t = tokens[i++];
    if (!t) throw syntax('Выражение оборвано: после знака ничего нет');
    if (t.t === 'num') {
      const num: Ast = { k: 'num', v: t.v, src: t.src };
      const slash = tokens[i];
      const den = tokens[i + 1];
      if (slash && slash.t === 'op' && slash.op === '/' && slash.frac && den && den.t === 'num') {
        i += 2;
        return { k: 'bin', op: '/', l: num, r: { k: 'num', v: den.v, src: den.src }, frac: true };
      }
      return num;
    }
    if (t.t === 'var') return { k: 'var', name: t.name };
    if (t.t === 'lp') {
      const x = expr();
      const c = tokens[i++];
      if (!c || c.t !== 'rp') throw syntax('Не закрыта скобка');
      return { k: 'paren', x };
    }
    throw syntax('Неожиданный знак в выражении');
  }
  if (tokens.length === 0) throw syntax('Пустое выражение');
  const ast = expr();
  if (i < tokens.length) throw syntax('Лишние символы в выражении');
  return ast;
}

export type Statement =
  | { kind: 'expr'; ast: Ast; decimalMode: boolean }
  | { kind: 'rel'; op: RelOp; left: Ast; right: Ast; decimalMode: boolean };

/** Text → statement. Returns null when the text is not a single maths expression/equation. */
export function parseStatement(raw: string): Statement | null {
  const norm = normalizeMathText(raw);
  if (!norm) return null;
  const tokens = tokenize(norm.text);
  const relIdx: number[] = [];
  let depth = 0;
  tokens.forEach((t, idx) => {
    if (t.t === 'lp') depth++;
    else if (t.t === 'rp') depth--;
    else if (t.t === 'rel') {
      if (depth !== 0) throw new MathError('Знак равенства внутри скобок', 'syntax');
      relIdx.push(idx);
    }
  });
  if (relIdx.length > 1) throw new MathError('В задании несколько знаков равенства или сравнения', 'unsupported');
  if (relIdx.length === 0) return { kind: 'expr', ast: parseAst(tokens), decimalMode: norm.decimalMode };
  const at = relIdx[0] as number;
  const rel = tokens[at] as { t: 'rel'; op: RelOp };
  const left = tokens.slice(0, at);
  const right = tokens.slice(at + 1);
  if (left.length === 0 || right.length === 0) throw new MathError('С одной стороны знака ничего нет', 'syntax');
  return { kind: 'rel', op: rel.op, left: parseAst(left), right: parseAst(right), decimalMode: norm.decimalMode };
}

export function variablesOf(a: Ast, into = new Set<string>()): Set<string> {
  switch (a.k) {
    case 'var':
      into.add(a.name);
      break;
    case 'neg':
    case 'paren':
      variablesOf(a.x, into);
      break;
    case 'bin':
      variablesOf(a.l, into);
      variablesOf(a.r, into);
      break;
    default:
  }
  return into;
}

export function evalAst(a: Ast, bind?: { name: string; value: Q }): Q {
  switch (a.k) {
    case 'num':
      return a.v;
    case 'var':
      if (bind && bind.name === a.name) return bind.value;
      throw new MathError(`Неизвестное значение переменной ${a.name}`, 'unsupported');
    case 'neg':
      return neg(evalAst(a.x, bind));
    case 'paren':
      return evalAst(a.x, bind);
    case 'bin': {
      const l = evalAst(a.l, bind);
      const r = evalAst(a.r, bind);
      switch (a.op) {
        case '+':
          return add(l, r);
        case '-':
          return sub(l, r);
        case '*':
          return mul(l, r);
        case '/':
          return div(l, r);
        case '^':
          if (!isInt(r)) throw new MathError('Дробные степени встроенный решатель не поддерживает', 'unsupported');
          if (isZero(l) && r.n < 0n) throw new MathError('Деление на ноль', 'div0');
          return pow(l, Number(r.n));
      }
    }
  }
}

// ─── TeX for expressions ────────────────────────────────────────────────────

function isAtomic(a: Ast): boolean {
  return a.k === 'num' || a.k === 'var' || a.k === 'paren' || (a.k === 'bin' && a.op === '*' && !!a.implicit && isAtomic(a.l) && isAtomic(a.r));
}
const unwrap = (a: Ast): Ast => (a.k === 'paren' ? a.x : a);

export function astTex(a: Ast): string {
  switch (a.k) {
    case 'num':
      return a.src.includes('.') ? a.src.replace('.', '{,}') : a.src;
    case 'var':
      return a.name;
    case 'neg':
      return `-${astTex(a.x)}`;
    case 'paren':
      return `\\left(${astTex(a.x)}\\right)`;
    case 'bin': {
      const L = astTex(a.l);
      const R = astTex(a.r);
      switch (a.op) {
        case '+':
          return `${L} + ${R}`;
        case '-':
          return `${L} - ${R}`;
        case '*':
          return a.implicit ? `${L}${R}` : `${L} \\cdot ${R}`;
        case '/':
          if (a.frac) return `\\frac{${L}}{${R}}`;
          if (a.colon) return `${L} \\mathbin{:} ${R}`;
          return isAtomic(a.l) && isAtomic(a.r) ? `\\frac{${astTex(unwrap(a.l))}}{${astTex(unwrap(a.r))}}` : `${L} \\mathbin{:} ${R}`;
        case '^':
          return `${L}^{${astTex(unwrap(a.r))}}`;
      }
    }
  }
}

// ─── Polynomials in one variable (index = degree) ───────────────────────────

export type Poly = Q[];
const MAX_DEGREE = 8;

const pTrim = (p: Poly): Poly => {
  const r = p.slice();
  while (r.length > 0 && isZero(r[r.length - 1] as Q)) r.pop();
  return r;
};
export const pAdd = (a: Poly, b: Poly): Poly => {
  const n = Math.max(a.length, b.length);
  const r: Poly = [];
  for (let i = 0; i < n; i++) r.push(add(a[i] ?? ZERO, b[i] ?? ZERO));
  return pTrim(r);
};
export const pNeg = (a: Poly): Poly => a.map(neg);
export const pSub = (a: Poly, b: Poly): Poly => pAdd(a, pNeg(b));
export const pMul = (a: Poly, b: Poly): Poly => {
  if (a.length === 0 || b.length === 0) return [];
  const r: Poly = Array.from({ length: a.length + b.length - 1 }, () => ZERO);
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) r[i + j] = add(r[i + j] as Q, mul(a[i] as Q, b[j] as Q));
  if (r.length - 1 > MAX_DEGREE) throw new MathError('Степень многочлена слишком велика', 'unsupported');
  return pTrim(r);
};

/** Expression → polynomial in `v`. Throws `unsupported` for anything that is not a polynomial. */
export function toPoly(a: Ast, v: string): Poly {
  switch (a.k) {
    case 'num':
      return pTrim([a.v]);
    case 'var':
      if (a.name !== v) throw new MathError('В задании больше одной переменной', 'unsupported');
      return [ZERO, ONE];
    case 'neg':
      return pNeg(toPoly(a.x, v));
    case 'paren':
      return toPoly(a.x, v);
    case 'bin': {
      switch (a.op) {
        case '+':
          return pAdd(toPoly(a.l, v), toPoly(a.r, v));
        case '-':
          return pSub(toPoly(a.l, v), toPoly(a.r, v));
        case '*':
          return pMul(toPoly(a.l, v), toPoly(a.r, v));
        case '/': {
          const den = toPoly(a.r, v);
          if (den.length !== 1) throw new MathError('Переменная в знаменателе: такие уравнения решает только ИИ', 'unsupported');
          const inv = div(ONE, den[0] as Q);
          return pTrim(toPoly(a.l, v).map((c) => mul(c, inv)));
        }
        case '^': {
          if (variablesOf(a.r).size > 0) throw new MathError('Переменная в показателе степени: такие уравнения решает только ИИ', 'unsupported');
          const e = evalAst(a.r);
          if (!isInt(e) || e.n < 0n || e.n > BigInt(MAX_DEGREE)) throw new MathError('Поддерживаются целые степени от 0 до 8', 'unsupported');
          let res: Poly = [ONE];
          const base = toPoly(a.l, v);
          for (let i = 0; i < Number(e.n); i++) res = pMul(res, base);
          return res;
        }
      }
    }
  }
}

export function polyTex(p: Poly, v = 'x', decimal = false): string {
  if (p.length === 0) return '0';
  let out = '';
  for (let d = p.length - 1; d >= 0; d--) {
    const c = p[d] as Q;
    if (isZero(c)) continue;
    const negative = c.n < 0n;
    const ac = negative ? neg(c) : c;
    const mono = d === 0 ? '' : d === 1 ? v : `${v}^{${d}}`;
    const body = d > 0 && eq(ac, ONE) ? mono : fmtTex(ac, decimal) + mono;
    out += out === '' ? (negative ? '-' : '') + body : (negative ? ' - ' : ' + ') + body;
  }
  return out;
}

export const polyEval = (p: Poly, x: Q): Q => p.reduceRight((acc, c) => add(mul(acc, x), c), ZERO);
