/** Step-by-step evaluation of a variable-free expression in school order of operations. */
import type { Ast, Q } from './math.ts';
import { MathError, add, div, fmtTex, isInt, mul, neg, pow, q, sub } from './math.ts';

type Item =
  | { t: 'n'; v: Q; tex: string }
  | { t: 'op'; op: '+' | '-' | '*' | '/' | '^' }
  | { t: 'neg' }
  | { t: 'lp' }
  | { t: 'rp' };

export interface ExprStep {
  /** TeX of the single action, e.g. "3 \cdot 4 = 12" */
  action: string;
  /** Russian name of the action */
  name: string;
  /** TeX of the whole expression after the action */
  expr: string;
}

export interface ExprSteps {
  start: string;
  steps: ExprStep[];
  result: Q;
}

const OP_TEX: Record<string, string> = { '+': ' + ', '-': ' - ', '*': ' \\cdot ', '/': ' \\mathbin{:} ', '^': '^' };
const OP_NAME: Record<string, string> = { '+': 'сложение', '-': 'вычитание', '*': 'умножение', '/': 'деление', '^': 'возведение в степень' };

function flatten(a: Ast, out: Item[]): void {
  switch (a.k) {
    case 'num':
      out.push({ t: 'n', v: a.v, tex: a.src.includes('.') ? a.src.replace('.', '{,}') : a.src });
      return;
    case 'var':
      throw new MathError('В выражении есть переменная', 'unsupported');
    case 'neg':
      out.push({ t: 'neg' });
      flatten(a.x, out);
      return;
    case 'paren':
      out.push({ t: 'lp' });
      flatten(a.x, out);
      out.push({ t: 'rp' });
      return;
    case 'bin':
      if (a.frac && a.l.k === 'num' && a.r.k === 'num') {
        out.push({ t: 'n', v: div(a.l.v, a.r.v), tex: `\\frac{${a.l.src}}{${a.r.src}}` });
        return;
      }
      flatten(a.l, out);
      out.push({ t: 'op', op: a.op });
      flatten(a.r, out);
  }
}

function wrapNeg(it: Item, prev: Item | undefined): string {
  if (it.t !== 'n') return '';
  const negative = it.v.n < 0n;
  return negative && prev && prev.t === 'op' ? `\\left(${it.tex}\\right)` : it.tex;
}

function render(items: Item[]): string {
  let s = '';
  items.forEach((it, i) => {
    const prev = items[i - 1];
    if (it.t === 'n') {
      const body = wrapNeg(it, prev);
      s += prev && prev.t === 'op' && prev.op === '^' ? `{${body}}` : body;
    } else if (it.t === 'op') s += OP_TEX[it.op];
    else if (it.t === 'neg') s += '-';
    else if (it.t === 'lp') s += '\\left(';
    else s += '\\right)';
  });
  return s;
}

/** Applies the rules that need no explanation: (5) → 5, −(5) → −5. */
function tidy(items: Item[], decimal: boolean): Item[] {
  let cur = items;
  for (let guard = 0; guard < 200; guard++) {
    let changed = false;
    for (let i = 0; i < cur.length; i++) {
      const a = cur[i] as Item;
      const b = cur[i + 1];
      const c = cur[i + 2];
      const d = cur[i + 3];
      if (a.t === 'lp' && b && b.t === 'n' && c && c.t === 'rp') {
        cur = [...cur.slice(0, i), b, ...cur.slice(i + 3)];
        changed = true;
        break;
      }
      const before = cur[i - 1];
      if (a.t === 'neg' && b && b.t === 'n' && !(c && c.t === 'op' && c.op === '^') && (!before || before.t === 'op' || before.t === 'lp' || before.t === 'neg')) {
        const v = neg(b.v);
        cur = [...cur.slice(0, i), { t: 'n', v, tex: fmtTex(v, decimal) }, ...cur.slice(i + 2)];
        changed = true;
        break;
      }
      void d;
    }
    if (!changed) return cur;
  }
  return cur;
}

function applyOp(op: string, a: Q, b: Q): Q {
  switch (op) {
    case '+':
      return add(a, b);
    case '-':
      return sub(a, b);
    case '*':
      return mul(a, b);
    case '/':
      return div(a, b);
    default:
      if (!isInt(b)) throw new MathError('Дробные степени встроенный решатель не поддерживает', 'unsupported');
      if (a.n === 0n && b.n < 0n) throw new MathError('Деление на ноль', 'div0');
      return pow(a, Number(b.n));
  }
}

export function evaluateWithSteps(ast: Ast, decimal: boolean, startTex: string): ExprSteps {
  let items: Item[] = [];
  flatten(ast, items);
  items = tidy(items, decimal);
  const steps: ExprStep[] = [];
  for (let guard = 0; guard < 120; guard++) {
    if (items.length === 1 && items[0]?.t === 'n') break;
    let lo = 0;
    let hi = items.length;
    const firstRp = items.findIndex((x) => x.t === 'rp');
    if (firstRp >= 0) {
      hi = firstRp;
      for (let i = firstRp - 1; i >= 0; i--) {
        if ((items[i] as Item).t === 'lp') {
          lo = i + 1;
          break;
        }
      }
    }
    let idx = -1;
    for (let i = hi - 1; i >= lo; i--) {
      const it = items[i] as Item;
      if (it.t === 'op' && it.op === '^') {
        idx = i;
        break;
      }
    }
    if (idx < 0) for (let i = lo; i < hi; i++) {
      const it = items[i] as Item;
      if (it.t === 'op' && (it.op === '*' || it.op === '/')) {
        idx = i;
        break;
      }
    }
    if (idx < 0) for (let i = lo; i < hi; i++) {
      const it = items[i] as Item;
      if (it.t === 'op' && (it.op === '+' || it.op === '-')) {
        idx = i;
        break;
      }
    }
    const opItem = items[idx];
    const left = items[idx - 1];
    const right = items[idx + 1];
    if (!opItem || opItem.t !== 'op' || !left || left.t !== 'n' || !right || right.t !== 'n') throw new MathError('Не удалось разобрать порядок действий', 'syntax');
    const v = applyOp(opItem.op, left.v, right.v);
    const res: Item = { t: 'n', v, tex: fmtTex(v, decimal) };
    const rightTex = right.v.n < 0n ? `\\left(${right.tex}\\right)` : right.tex;
    const exponent = opItem.op === '^' ? `^{${right.tex}}` : `${OP_TEX[opItem.op]}${rightTex}`;
    const action = `${left.tex}${exponent} = ${res.tex}`;
    items = tidy([...items.slice(0, idx - 1), res, ...items.slice(idx + 2)], decimal);
    steps.push({ action, name: firstRp >= 0 ? `${OP_NAME[opItem.op]} в скобках` : OP_NAME[opItem.op] as string, expr: render(items) });
  }
  const last = items[0];
  if (!last || last.t !== 'n') throw new MathError('Не удалось вычислить выражение', 'syntax');
  const result = last.v;
  const finalTex = fmtTex(result, decimal);
  if (steps.length === 0 && last.tex !== finalTex) steps.push({ action: `${last.tex} = ${finalTex}`, name: 'сокращение дроби', expr: finalTex });
  return { start: startTex, steps, result: q(result.n, result.d) };
}
