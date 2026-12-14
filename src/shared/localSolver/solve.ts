/**
 * Built-in solver: numeric expressions, expression simplification, linear/quadratic equations and linear
 * inequalities with one variable. Everything is exact (rational arithmetic) and every result is checked by
 * substitution. Anything else is reported as unsupported so that an AI provider can take over.
 */
import type { SolutionVariant, VerificationInfo } from '../types.ts';
import type { Ast, Poly, Q, RelOp } from './math.ts';
import {
  MathError, ONE, ZERO, absQ, add, astTex, cmp, div, eq, evalAst, fmtAnswer, fmtTex, fmtText, gcd, isInt, isZero, mul, neg,
  parseStatement, pSub, polyEval, polyTex, simplifyRoot, sqrtExact, sub, toNumber, toPoly, variablesOf, q,
} from './math.ts';
import { evaluateWithSteps } from './steps.ts';

export interface LocalSolution {
  kind: 'expression' | 'simplify' | 'comparison' | 'linear' | 'quadratic' | 'inequality';
  answer: string;
  answerTex: string;
  /** exact rational roots for verification of other solvers; null when not applicable */
  roots: Q[] | 'all' | 'none' | null;
  rootsExact: boolean;
  variants: SolutionVariant[];
  verification: VerificationInfo;
}

export type LocalOutcome = { ok: true; solution: LocalSolution } | { ok: false; reason: 'unsupported' | 'error'; message: string };

const dm = (t: string): string => `$$${t}$$`;
const im = (t: string): string => `$${t}$`;
const REL_TEX: Record<RelOp, string> = { '=': '=', '<': '<', '>': '>', '<=': '\\leq', '>=': '\\geq' };
const REL_TEXT: Record<RelOp, string> = { '=': '=', '<': '<', '>': '>', '<=': '≤', '>=': '≥' };
const SUB = ['₀', '₁', '₂'];

function variant(kind: SolutionVariant['kind'], title: string, blocks: string[]): SolutionVariant {
  return { id: `local-${kind}`, kind, title, body: blocks.join('\n\n') };
}

function verified(note: string): VerificationInfo {
  return { performed: true, method: 'local-solver', verdict: 'match', note };
}

function numStep(i: number, text: string): string {
  return `${i}. ${text}`;
}

/** Replaces the variable by a value (cloning the tree and making every product explicit). */
function subst(a: Ast, name: string, v: Q, decimal: boolean): Ast {
  switch (a.k) {
    case 'num':
      return a;
    case 'var': {
      const node: Ast = { k: 'num', v, src: fmtTex(v, decimal) };
      return v.n < 0n || !isInt(v) ? { k: 'paren', x: node } : node;
    }
    case 'neg':
      return { k: 'neg', x: subst(a.x, name, v, decimal) };
    case 'paren':
      return { k: 'paren', x: subst(a.x, name, v, decimal) };
    case 'bin':
      return { k: 'bin', op: a.op, l: subst(a.l, name, v, decimal), r: subst(a.r, name, v, decimal), ...(a.colon ? { colon: true } : {}), ...(a.frac ? { frac: true } : {}) };
  }
}

const par = (v: Q, decimal: boolean): string => (v.n < 0n ? `\\left(${fmtTex(v, decimal)}\\right)` : fmtTex(v, decimal));

interface RootOut {
  tex: string;
  text: string;
  value: Q | null;
  approx: number;
  /** irrational root = p + s·√m (exact data for the Vieta check) */
  parts?: { p: Q; s: Q; m: bigint };
}

const rationalRoot = (v: Q, decimal: boolean): RootOut => ({ tex: fmtTex(v, decimal), text: fmtText(v), value: v, approx: toNumber(v) });

/** √r for a non-negative rational r in the simplest form. */
function sqrtOut(r: Q): RootOut {
  const ex = sqrtExact(r);
  if (ex) return rationalRoot(ex, false);
  const { k, m } = simplifyRoot(r.n * r.d);
  const g = gcd(k, r.d);
  const kk = k / g;
  const dd = r.d / g;
  const top = `${kk === 1n ? '' : kk}\\sqrt{${m}}`;
  const topText = `${kk === 1n ? '' : kk}√${m}`;
  return { tex: dd === 1n ? top : `\\frac{${top}}{${dd}}`, text: dd === 1n ? topText : `${topText}/${dd}`, value: null, approx: Math.sqrt(toNumber(r)), parts: { p: ZERO, s: q(kk, dd), m } };
}

const approx3 = (x: number): string => (Math.round(x * 1000) / 1000).toString().replace('.', ',').replace('-', '−');

function rootsAnswer(name: string, roots: RootOut[]): { text: string; tex: string } {
  if (roots.length === 0) return { text: 'действительных корней нет', tex: '\\text{действительных корней нет}' };
  if (roots.length === 1) return { text: `${name} = ${(roots[0] as RootOut).text}`, tex: `${name} = ${(roots[0] as RootOut).tex}` };
  const text = roots.map((r, i) => `${name}${SUB[i + 1]} = ${r.text}`).join(', ');
  const tex = roots.map((r, i) => `${name}_{${i + 1}} = ${r.tex}`).join(',\\; ');
  return { text, tex };
}

// ─── entry point ────────────────────────────────────────────────────────────

export function solveLocally(text: string): LocalOutcome {
  try {
    const st = parseStatement(text);
    if (!st) return { ok: false, reason: 'unsupported', message: 'Это не похоже на числовое выражение или уравнение.' };
    const vars = new Set<string>();
    if (st.kind === 'expr') variablesOf(st.ast, vars);
    else {
      variablesOf(st.left, vars);
      variablesOf(st.right, vars);
    }
    if (vars.size > 1) return { ok: false, reason: 'unsupported', message: 'Встроенный решатель работает с одной переменной.' };
    const v = [...vars][0] ?? 'x';
    if (st.kind === 'expr') return { ok: true, solution: vars.size === 0 ? solveExpression(st.ast, st.decimalMode) : simplifyExpression(st.ast, v, st.decimalMode) };
    if (vars.size === 0) return { ok: true, solution: solveComparison(st.left, st.right, st.op, st.decimalMode) };
    const P = pSub(toPoly(st.left, v), toPoly(st.right, v));
    const deg = P.length - 1;
    if (st.op === '=') {
      if (deg <= 1) return { ok: true, solution: solveLinear(st.left, st.right, P, v, st.decimalMode) };
      if (deg === 2) return { ok: true, solution: solveQuadratic(st.left, st.right, P, v, st.decimalMode) };
      return { ok: false, reason: 'unsupported', message: 'Уравнения выше второй степени встроенный решатель не решает.' };
    }
    if (deg <= 1) return { ok: true, solution: solveInequality(st.left, st.right, st.op, P, v, st.decimalMode) };
    return { ok: false, reason: 'unsupported', message: 'Квадратные и более сложные неравенства встроенный решатель не решает.' };
  } catch (e) {
    if (e instanceof MathError) {
      if (e.code === 'unsupported') return { ok: false, reason: 'unsupported', message: e.message };
      return { ok: false, reason: 'error', message: e.code === 'div0' ? 'В задании есть деление на ноль — оно не определено.' : e.message };
    }
    throw e;
  }
}

// ─── expressions ────────────────────────────────────────────────────────────

function evalFloat(a: Ast): number {
  switch (a.k) {
    case 'num':
      return toNumber(a.v);
    case 'var':
      return NaN;
    case 'neg':
      return -evalFloat(a.x);
    case 'paren':
      return evalFloat(a.x);
    case 'bin': {
      const l = evalFloat(a.l);
      const r = evalFloat(a.r);
      return a.op === '+' ? l + r : a.op === '-' ? l - r : a.op === '*' ? l * r : a.op === '/' ? l / r : Math.pow(l, r);
    }
  }
}

function solveExpression(ast: Ast, decimal: boolean): LocalSolution {
  const startTex = astTex(ast);
  const run = evaluateWithSteps(ast, decimal, startTex);
  const resTex = fmtTex(run.result, decimal);
  const answer = fmtAnswer(run.result);
  const detailed: string[] = [
    '**Порядок действий:** сначала скобки, затем степени, потом умножение и деление слева направо, в конце сложение и вычитание.',
    dm(startTex),
    ...run.steps.map((s, i) => numStep(i + 1, `${s.name[0]?.toUpperCase()}${s.name.slice(1)}: ${im(s.action)}. Получаем ${im(s.expr)}`)),
    `**Ответ:** ${im(resTex)}${isInt(run.result) ? '' : ` (${answer})`}`,
  ];
  if (run.steps.length === 0) detailed.splice(2, 0, 'Выражение уже записано одним числом.');
  const chain = [startTex, ...run.steps.map((s) => s.expr)];
  const short = [dm(chain.join(' = ')), `**Ответ:** ${im(resTex)}`];
  const variants = [variant('detailed', 'Подробное решение', detailed), variant('short', 'Кратко для тетради', short)];
  const f = evalFloat(ast);
  const floatOk = Number.isFinite(f) && Math.abs(f - toNumber(run.result)) <= 1e-9 * Math.max(1, Math.abs(f));
  const hasDivision = /frac|mathbin\{:\}/.test(startTex);
  if (hasDivision) {
    variants.push(
      variant('check', 'Проверка', [
        'Независимо пересчитаем то же выражение в десятичных числах (обыкновенные дроби переведём в десятичные).',
        dm(`${startTex} \\approx ${approx3(f).replace(',', '{,}')}`),
        floatOk ? `Приближённое значение совпадает с ${im(resTex)}${answer === fmtText(run.result) ? '' : ` (${answer})`}. ✓` : 'Приближённое значение отличается — перепроверьте запись выражения.',
      ]),
    );
  }
  return {
    kind: 'expression',
    answer,
    answerTex: resTex,
    roots: [run.result],
    rootsExact: true,
    variants,
    verification: floatOk ? verified('Результат совпал с независимым пересчётом в десятичных числах') : { performed: true, method: 'local-solver', verdict: 'unknown', note: 'Контрольный пересчёт дал заметно другое значение' },
  };
}

function simplifyExpression(ast: Ast, v: string, decimal: boolean): LocalSolution {
  const poly = toPoly(ast, v);
  const res = polyTex(poly, v, decimal);
  const startTex = astTex(ast);
  const variants = [
    variant('detailed', 'Подробное решение', [
      dm(startTex),
      numStep(1, 'Раскроем скобки, перемножим выражения и приведём подобные слагаемые (слагаемые с одинаковой степенью переменной складываем).'),
      dm(`${startTex} = ${res}`),
      `**Ответ:** ${im(res)}`,
    ]),
    variant('short', 'Кратко для тетради', [dm(`${startTex} = ${res}`)]),
  ];
  const probe = q(3, 2);
  const lhs = evalAst(ast, { name: v, value: probe });
  const ok = eq(lhs, polyEval(poly, probe));
  if (ok) {
    variants.push(
      variant('check', 'Проверка', [
        `Подставим $${v} = \\frac{3}{2}$ в исходное выражение и в результат: оба раза получается ${im(fmtTex(lhs))}. ✓`,
      ]),
    );
  }
  return { kind: 'simplify', answer: res.replace(/\\frac\{(\d+)\}\{(\d+)\}/g, '$1/$2').replace(/\^\{(\d+)\}/g, '^$1').replace(/-/g, '−'), answerTex: res, roots: null, rootsExact: true, variants, verification: ok ? verified('Исходное и упрощённое выражения совпали при проверочной подстановке') : { performed: true, method: 'local-solver', verdict: 'unknown', note: null } };
}

function solveComparison(left: Ast, right: Ast, op: RelOp, decimal: boolean): LocalSolution {
  const l = evalAst(left);
  const r = evalAst(right);
  const c = cmp(l, r);
  const truth = op === '=' ? c === 0 : op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0;
  const lt = fmtTex(l, decimal);
  const rt = fmtTex(r, decimal);
  const word = truth ? 'верно' : 'неверно';
  const body = [dm(`${astTex(left)} ${REL_TEX[op]} ${astTex(right)}`), `Левая часть равна ${im(lt)}, правая равна ${im(rt)}.`, dm(`${lt} ${REL_TEX[op]} ${rt}`), `**Ответ:** утверждение ${word}.`];
  return {
    kind: 'comparison',
    answer: word,
    answerTex: `\\text{${word}}`,
    roots: null,
    rootsExact: true,
    variants: [variant('detailed', 'Подробное решение', body), variant('short', 'Кратко для тетради', [dm(`${lt} ${REL_TEX[op]} ${rt}`), `**Ответ:** ${word}.`])],
    verification: verified('Обе части вычислены точно'),
  };
}

// ─── linear equation ────────────────────────────────────────────────────────

function substitutionCheck(left: Ast, right: Ast, v: string, x: Q, decimal: boolean): { lines: string[]; ok: boolean } {
  const lv = evalAst(left, { name: v, value: x });
  const rv = evalAst(right, { name: v, value: x });
  const ok = eq(lv, rv);
  const lt = astTex(subst(left, v, x, decimal));
  const rt = astTex(subst(right, v, x, decimal));
  return {
    ok,
    lines: [
      dm(`${lt} = ${fmtTex(lv, decimal)}`),
      dm(`${rt} = ${fmtTex(rv, decimal)}`),
      ok ? `Обе части равны ${im(fmtTex(lv, decimal))}, значит ${im(`${v} = ${fmtTex(x, decimal)}`)} — верный корень. ✓` : 'Части не равны — найденное значение не подходит.',
    ],
  };
}

function solveLinear(left: Ast, right: Ast, P: Poly, v: string, decimal: boolean): LocalSolution {
  const L = toPoly(left, v);
  const R = toPoly(right, v);
  const origTex = `${astTex(left)} = ${astTex(right)}`;
  if (P.length === 0) {
    const body = [dm(origTex), 'После упрощения обе части совпадают, поэтому равенство верно при любом значении переменной.', `**Ответ:** ${im(v)} — любое число.`];
    return { kind: 'linear', answer: `${v} — любое число`, answerTex: `${v} \\in \\mathbb{R}`, roots: 'all', rootsExact: true, variants: [variant('detailed', 'Подробное решение', body)], verification: verified('Разность частей тождественно равна нулю') };
  }
  if (P.length === 1) {
    const body = [dm(origTex), `После упрощения получается ${im(`${fmtTex(P[0] as Q, decimal)} = 0`)}, а это неверно при любом значении ${im(v)}.`, '**Ответ:** решений нет.'];
    return { kind: 'linear', answer: 'решений нет', answerTex: '\\text{решений нет}', roots: 'none', rootsExact: true, variants: [variant('detailed', 'Подробное решение', body)], verification: verified('Разность частей — ненулевая константа') };
  }
  const a = P[1] as Q;
  const x = neg(div(P[0] ?? ZERO, a));
  const aEq = sub(L[1] ?? ZERO, R[1] ?? ZERO);
  const bEq = sub(R[0] ?? ZERO, L[0] ?? ZERO);
  const simplifyShown = astTex(left) !== polyTex(L, v, decimal) || astTex(right) !== polyTex(R, v, decimal);
  const moves = !isZero(R[1] ?? ZERO) || !isZero(L[0] ?? ZERO);
  const xTex = fmtTex(x, decimal);
  const coefTex = eq(aEq, ONE) ? v : eq(aEq, neg(ONE)) ? `-${v}` : `${fmtTex(aEq, decimal)}${v}`;
  const steps: string[] = [dm(origTex)];
  let n = 1;
  if (simplifyShown) {
    steps.push(numStep(n++, 'Раскроем скобки и приведём подобные слагаемые в каждой части.'), dm(`${polyTex(L, v, decimal)} = ${polyTex(R, v, decimal)}`));
  }
  if (moves) {
    steps.push(numStep(n++, `Перенесём слагаемые с ${im(v)} влево, а числа вправо. При переносе через знак равенства знак слагаемого меняется на противоположный.`), dm(`${coefTex} = ${fmtTex(bEq, decimal)}`));
  }
  if (!eq(aEq, ONE)) {
    steps.push(numStep(n++, `Разделим обе части на коэффициент при ${im(v)}, то есть на ${im(fmtTex(aEq, decimal))}.`), dm(`${v} = \\frac{${fmtTex(bEq, decimal)}}{${fmtTex(aEq, decimal)}} = ${xTex}`));
  }
  steps.push(`**Ответ:** ${im(`${v} = ${xTex}`)}${isInt(x) ? '' : ` (${fmtAnswer(x)})`}`);
  const shortLines = [dm(origTex)];
  if (simplifyShown) shortLines.push(dm(`${polyTex(L, v, decimal)} = ${polyTex(R, v, decimal)}`));
  if (moves) shortLines.push(dm(`${coefTex} = ${fmtTex(bEq, decimal)}`));
  shortLines.push(dm(`${v} = ${xTex}`), `**Ответ:** ${im(`${v} = ${xTex}`)}`);
  const chk = substitutionCheck(left, right, v, x, decimal);
  return {
    kind: 'linear',
    answer: `${v} = ${fmtAnswer(x)}`,
    answerTex: `${v} = ${xTex}`,
    roots: [x],
    rootsExact: true,
    variants: [variant('detailed', 'Подробное решение', steps), variant('short', 'Кратко для тетради', shortLines), variant('check', 'Проверка', ['Подставим найденное значение в исходное уравнение.', ...chk.lines])],
    verification: chk.ok ? verified('Корень подставлен в исходное уравнение: обе части равны') : { performed: true, method: 'local-solver', verdict: 'mismatch', note: 'Подстановка не сошлась' },
  };
}

// ─── linear inequality ──────────────────────────────────────────────────────

function intervalTex(op: RelOp, c: string): string {
  switch (op) {
    case '<':
      return `\\left(-\\infty;\\, ${c}\\right)`;
    case '<=':
      return `\\left(-\\infty;\\, ${c}\\right]`;
    case '>':
      return `\\left(${c};\\, +\\infty\\right)`;
    default:
      return `\\left[${c};\\, +\\infty\\right)`;
  }
}
const FLIP: Record<RelOp, RelOp> = { '<': '>', '>': '<', '<=': '>=', '>=': '<=', '=': '=' };
const holds = (c: number, op: RelOp): boolean => (op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : op === '>=' ? c >= 0 : c === 0);

function solveInequality(left: Ast, right: Ast, op: RelOp, P: Poly, v: string, decimal: boolean): LocalSolution {
  const origTex = `${astTex(left)} ${REL_TEX[op]} ${astTex(right)}`;
  if (P.length <= 1) {
    const c0 = P[0] ?? ZERO;
    const all = holds(cmp(c0, ZERO), op);
    const body = [dm(origTex), `После упрощения остаётся сравнение ${im(`${fmtTex(c0, decimal)} ${REL_TEX[op]} 0`)}, оно ${all ? 'верно' : 'неверно'} при любом ${im(v)}.`, all ? `**Ответ:** ${im(v)} — любое число.` : '**Ответ:** решений нет.'];
    return { kind: 'inequality', answer: all ? `${v} — любое число` : 'решений нет', answerTex: all ? `${v} \\in \\mathbb{R}` : '\\varnothing', roots: all ? 'all' : 'none', rootsExact: true, variants: [variant('detailed', 'Подробное решение', body)], verification: verified('Разность частей — константа') };
  }
  const a = P[1] as Q;
  const bound = neg(div(P[0] ?? ZERO, a));
  const flipped = a.n < 0n;
  const finalOp = flipped ? FLIP[op] : op;
  const bt = fmtTex(bound, decimal);
  const steps = [
    dm(origTex),
    numStep(1, `Перенесём всё в левую часть и упростим: ${im(`${polyTex(P, v, decimal)} ${REL_TEX[op]} 0`)}.`),
    numStep(2, `Перенесём число вправо и разделим на ${im(fmtTex(a, decimal))}.${flipped ? ' Коэффициент отрицательный, поэтому **знак неравенства меняется на противоположный**.' : ''}`),
    dm(`${v} ${REL_TEX[finalOp]} ${bt}`),
    `**Ответ:** ${im(`${v} ${REL_TEX[finalOp]} ${bt}`)}, то есть ${im(`${v} \\in ${intervalTex(finalOp, bt)}`)}.`,
  ];
  const inside = finalOp === '<' || finalOp === '<=' ? sub(bound, ONE) : add(bound, ONE);
  const outside = finalOp === '<' || finalOp === '<=' ? add(bound, ONE) : sub(bound, ONE);
  const test = (x: Q): { tex: string; ok: boolean } => {
    const lv = evalAst(left, { name: v, value: x });
    const rv = evalAst(right, { name: v, value: x });
    const ok = holds(cmp(lv, rv), op);
    return { tex: `${fmtTex(lv, decimal)} ${REL_TEX[op]} ${fmtTex(rv, decimal)}`, ok };
  };
  const tIn = test(inside);
  const tOut = test(outside);
  const tEdge = test(bound);
  const edgeIncluded = op === '<=' || op === '>=';
  const good = tIn.ok && !tOut.ok && tEdge.ok === edgeIncluded;
  const check = [
    'Проверим пробными значениями.',
    numStep(1, `${im(`${v} = ${fmtTex(inside, decimal)}`)} (внутри ответа): ${im(tIn.tex)} — ${tIn.ok ? 'верно ✓' : 'неверно ✗'}.`),
    numStep(2, `${im(`${v} = ${fmtTex(outside, decimal)}`)} (вне ответа): ${im(tOut.tex)} — ${tOut.ok ? 'верно ✗' : 'неверно, так и должно быть ✓'}.`),
    numStep(3, `Граница ${im(`${v} = ${bt}`)}: ${im(tEdge.tex)} — ${tEdge.ok ? 'верно' : 'неверно'}, поэтому точка ${edgeIncluded ? 'входит' : 'не входит'} в ответ. ${tEdge.ok === edgeIncluded ? '✓' : '✗'}`),
  ];
  return {
    kind: 'inequality',
    answer: `${v} ${REL_TEXT[finalOp]} ${fmtAnswer(bound)}`,
    answerTex: `${v} ${REL_TEX[finalOp]} ${bt}`,
    roots: null,
    rootsExact: true,
    variants: [variant('detailed', 'Подробное решение', steps), variant('short', 'Кратко для тетради', [dm(origTex), dm(`${v} ${REL_TEX[finalOp]} ${bt}`), `**Ответ:** ${im(`${v} \\in ${intervalTex(finalOp, bt)}`)}`]), variant('check', 'Проверка', check)],
    verification: good ? verified('Проверено пробными значениями внутри, вне и на границе') : { performed: true, method: 'local-solver', verdict: 'unknown', note: null },
  };
}

// ─── quadratic equation ─────────────────────────────────────────────────────

function lcmDen(coefs: Q[]): bigint {
  return coefs.reduce((acc, c) => (acc / gcd(acc, c.d)) * c.d, 1n);
}

function solveQuadratic(left: Ast, right: Ast, P: Poly, v: string, decimal: boolean): LocalSolution {
  const origTex = `${astTex(left)} = ${astTex(right)}`;
  let [c, b, a] = [P[0] ?? ZERO, P[1] ?? ZERO, P[2] as Q];
  const scaling: string[] = [];
  const m = lcmDen([a, b, c]);
  if (m > 1n) {
    [a, b, c] = [mul(a, q(m)), mul(b, q(m)), mul(c, q(m))];
    scaling.push(`Избавимся от дробей: умножим обе части на ${m}.`);
  }
  const g = gcd(gcd(a.n, b.n), c.n);
  if (g > 1n) {
    [a, b, c] = [div(a, q(g)), div(b, q(g)), div(c, q(g))];
    scaling.push(`Разделим обе части на ${g}, чтобы числа стали меньше.`);
  }
  if (a.n < 0n) {
    [a, b, c] = [neg(a), neg(b), neg(c)];
    scaling.push('Умножим обе части на −1, чтобы старший коэффициент стал положительным.');
  }
  const std: Poly = [c, b, a];
  const stdTex = `${polyTex(std, v)} = 0`;
  const t = (x: Q): string => fmtTex(x, false);
  const steps: string[] = [dm(origTex)];
  let n = 1;
  const movedTex = `${polyTex(P, v, decimal)} = 0`;
  if (origTex !== movedTex) steps.push(numStep(n++, `Перенесём всё в левую часть и приведём к виду ${im(`a${v}^2 + b${v} + c = 0`)}.`), dm(movedTex));
  else steps.push(`Уравнение уже имеет вид ${im(`a${v}^2 + b${v} + c = 0`)}.`);
  let dLine: string | null = null;
  for (const s of scaling) steps.push(numStep(n++, s));
  if (scaling.length > 0 && stdTex !== movedTex) steps.push(dm(stdTex));
  steps.push(`Здесь ${im(`a = ${t(a)},\\; b = ${t(b)},\\; c = ${t(c)}`)}.`);

  let roots: RootOut[] = [];
  let kindWord = '';
  const alt: string[] = [];
  const bFull = b;
  const aFull = a;
  const zeroB = isZero(b);
  const zeroC = isZero(c);
  if (zeroB && zeroC) {
    steps.push(numStep(n++, `Остаётся ${im(`${v}^2 = 0`)}, откуда ${im(`${v} = 0`)}.`));
    roots = [rationalRoot(ZERO, false)];
    kindWord = 'один корень';
  } else if (zeroC) {
    const r2 = neg(div(b, a));
    steps.push(numStep(n++, `Неполное уравнение: вынесем ${im(v)} за скобки.`), dm(`${v}\\left(${polyTex([b, a], v)}\\right) = 0`), numStep(n++, `Произведение равно нулю, когда один из множителей равен нулю: ${im(`${v} = 0`)} или ${im(`${polyTex([b, a], v)} = 0`)}, откуда ${im(`${v} = ${t(r2)}`)}.`));
    roots = [rationalRoot(ZERO, false), rationalRoot(r2, false)].sort((x, y) => x.approx - y.approx);
    kindWord = 'два корня';
  } else if (zeroB) {
    const r = neg(div(c, a));
    steps.push(numStep(n++, `Неполное уравнение без члена с ${im(v)}: перенесём число и разделим на ${im(t(a))}.`), dm(`${v}^2 = ${t(r)}`));
    if (r.n < 0n) {
      steps.push(numStep(n++, `Квадрат числа не может быть отрицательным, поэтому действительных корней нет.`));
      kindWord = 'корней нет';
    } else {
      const s = sqrtOut(r);
      steps.push(numStep(n++, `Извлечём квадратный корень: ${im(`${v} = \\pm ${s.value ? s.tex : s.tex}`)}.`));
      const minus: RootOut = { tex: `-${s.tex}`, text: `−${s.text}`, value: s.value ? neg(s.value) : null, approx: -s.approx };
      if (s.parts) minus.parts = { p: ZERO, s: neg(s.parts.s), m: s.parts.m };
      roots = [minus, s];
      kindWord = 'два корня';
    }
  } else {
    const b2 = mul(b, b);
    const fourAC = mul(q(4), mul(a, c));
    const D = sub(b2, fourAC);
    dLine = dm(`D = ${par(b, false)}^2 - 4 \\cdot ${par(a, false)} \\cdot ${par(c, false)} = ${t(b2)} ${fourAC.n >= 0n ? '-' : '+'} ${t(absQ(fourAC))} = ${t(D)}`);
    steps.push(numStep(n++, 'Найдём дискриминант по формуле ' + im('D = b^2 - 4ac') + '.'), dLine);
    if (D.n < 0n) {
      steps.push(numStep(n++, `${im('D < 0')}, поэтому действительных корней нет.`));
      kindWord = 'корней нет';
    } else if (isZero(D)) {
      const r = neg(div(b, mul(q(2), a)));
      steps.push(numStep(n++, `${im('D = 0')}: уравнение имеет один корень ${im(`${v} = \\frac{-b}{2a}`)}.`), dm(`${v} = \\frac{-${par(b, false)}}{2 \\cdot ${par(a, false)}} = ${t(r)}`));
      roots = [rationalRoot(r, false)];
      kindWord = 'один корень';
    } else {
      const sq = sqrtExact(D);
      const den = mul(q(2), a);
      steps.push(numStep(n++, `${im('D > 0')}: два корня ${im(`${v}_{1,2} = \\frac{-b \\pm \\sqrt{D}}{2a}`)}.`));
      if (sq) {
        const r1 = div(sub(neg(b), sq), den);
        const r2 = div(add(neg(b), sq), den);
        steps.push(dm(`${v}_1 = \\frac{${t(neg(b))} - ${t(sq)}}{${t(den)}} = ${t(r1)}, \\qquad ${v}_2 = \\frac{${t(neg(b))} + ${t(sq)}}{${t(den)}} = ${t(r2)}`));
        roots = [rationalRoot(r1, false), rationalRoot(r2, false)].sort((x, y) => x.approx - y.approx);
      } else {
        const { k, m: mm } = simplifyRoot(D.n);
        steps.push(numStep(n++, k === 1n ? `Число ${im(t(D))} не является квадратом целого числа, поэтому корень остаётся в ответе: ${im(`\\sqrt{${t(D)}}`)}.` : `Число ${im(t(D))} не является квадратом, вынесем множитель из-под корня: ${im(`\\sqrt{${t(D)}} = ${k}\\sqrt{${mm}}`)}.`));
        const gg = gcd(gcd(b.n, k), den.n);
        const nb = neg(b).n / gg;
        const kk = k / gg;
        const dd = den.n / gg;
        const mk = (sgn: '-' | '+'): string => {
          const top = `${nb === 0n ? '' : nb}${sgn}${kk === 1n ? '' : kk}\\sqrt{${mm}}`;
          return dd === 1n ? top : `\\frac{${top}}{${dd}}`;
        };
        const mkText = (sgn: '−' | '+'): string => `${nb === 0n ? '' : `${nb < 0n ? '−' : ''}${nb < 0n ? -nb : nb}`}${sgn}${kk === 1n ? '' : kk}√${mm}`;
        const wrapT = (s: string): string => (dd === 1n ? s : `(${s})/${dd}`);
        const approxVal = (sgn: number): number => (Number(nb) + sgn * Number(kk) * Math.sqrt(Number(mm))) / Number(dd);
        const pPart = q(nb, dd);
        roots = [
          { tex: mk('-'), text: wrapT(mkText('−')), value: null, approx: approxVal(-1), parts: { p: pPart, s: q(-kk, dd), m: mm } },
          { tex: mk('+'), text: wrapT(mkText('+')), value: null, approx: approxVal(1), parts: { p: pPart, s: q(kk, dd), m: mm } },
        ].sort((x, y) => x.approx - y.approx);
        steps.push(dm(`${v}_{1,2} = ${mk('+').replace('+', '\\pm ')}`));
      }
      kindWord = 'два корня';
    }
  }

  const ans = rootsAnswer(v, roots);
  const approxNote = roots.some((r) => !r.value) ? ` (приближённо: ${roots.map((r, i) => `${v}${SUB[i + 1]} ≈ ${approx3(r.approx)}`).join(', ')})` : '';
  steps.push(`**Ответ:** ${im(ans.tex)}${roots.length === 0 ? '' : ` — ${kindWord}`}${approxNote}.`);

  // short
  const short = [dm(origTex)];
  if (stdTex !== origTex) short.push(dm(stdTex));
  if (dLine) short.push(dLine);
  short.push(dm(ans.tex), `**Ответ:** ${im(ans.tex)}`);

  // alternative: Vieta (rational roots, general case) or completing the square
  const general = !zeroB && !zeroC;
  const variants: SolutionVariant[] = [variant('detailed', 'Подробное решение', steps), variant('short', 'Кратко для тетради', short)];
  if (general) {
    const p = div(bFull, aFull);
    const r0 = div(c, aFull);
    const half = div(p, q(2));
    const rhs = sub(mul(half, half), r0);
    if (!eq(aFull, ONE)) alt.push(numStep(1, `Разделим уравнение на ${im(t(aFull))}, чтобы старший коэффициент стал равен 1.`), dm(`${polyTex([r0, p, ONE], v)} = 0`));
    if (roots.length === 2 && roots.every((r) => r.value) && eq(aFull, ONE)) {
      const [x1, x2] = [roots[0]?.value as Q, roots[1]?.value as Q];
      alt.length = 0;
      alt.push(
        'Метод подбора по теореме Виета для приведённого уравнения (коэффициент при ' + im(`${v}^2`) + ' равен 1).',
        numStep(1, `Сумма корней равна ${im(`-b = ${t(neg(bFull))}`)}, произведение равно ${im(`c = ${t(c)}`)}.`),
        numStep(2, `Подходят числа ${im(`${t(x1)}`)} и ${im(`${t(x2)}`)}: ${im(`${t(x1)} + ${par(x2, false)} = ${t(add(x1, x2))}`)} и ${im(`${t(x1)} \\cdot ${par(x2, false)} = ${t(mul(x1, x2))}`)}.`),
        `**Ответ:** ${im(ans.tex)}`,
      );
      variants.push(variant('alternative', 'Другой способ: теорема Виета', alt));
    } else {
      alt.push(
        numStep(eq(aFull, ONE) ? 1 : 2, `Выделим полный квадрат: прибавим и вычтем ${im(`\\left(${t(half)}\\right)^2`)}.`),
        dm(`\\left(${v} ${half.n < 0n ? '-' : '+'} ${t(absQ(half))}\\right)^2 = ${t(rhs)}`),
      );
      const k0 = eq(aFull, ONE) ? 1 : 2;
      if (rhs.n < 0n) alt.push(numStep(k0 + 1, 'Справа отрицательное число, а квадрат не может быть отрицательным — корней нет.'));
      else {
        const s = sqrtOut(rhs);
        alt.push(numStep(k0 + 1, `Извлечём корень из обеих частей: ${im(`${v} ${half.n < 0n ? '-' : '+'} ${t(absQ(half))} = \\pm ${s.tex}`)}.`), numStep(k0 + 2, `Отсюда ${im(`${v} = ${t(neg(half))} \\pm ${s.tex}`)}.`));
      }
      alt.push(`**Ответ:** ${im(ans.tex)}`);
      variants.push(variant('alternative', 'Другой способ: выделение полного квадрата', alt));
    }
  }

  // check
  const checks: string[] = [];
  let checkOk = true;
  if (roots.length > 0 && roots.every((r) => r.value)) {
    checks.push('Подставим каждый корень в исходное уравнение.');
    for (const r of roots) {
      const c1 = substitutionCheck(left, right, v, r.value as Q, decimal);
      checkOk = checkOk && c1.ok;
      checks.push(...c1.lines);
    }
  } else if (roots.length === 2 && roots[0]?.parts && roots[1]?.parts) {
    const { p: pp, s: ss, m: mm } = roots[1].parts;
    const sumQ = mul(q(2), pp);
    const prodQ = sub(mul(pp, pp), mul(mul(ss, ss), q(mm)));
    const wantSum = neg(div(b, a));
    const wantProd = div(c, a);
    checkOk = eq(sumQ, wantSum) && eq(prodQ, wantProd);
    checks.push(
      'Корни иррациональны, поэтому проверим их по теореме Виета: сумма корней равна ' + im('-\\frac{b}{a}') + ', произведение равно ' + im('\\frac{c}{a}') + '.',
      dm(`${v}_1 + ${v}_2 = 2 \\cdot ${par(pp, false)} = ${t(sumQ)}, \\qquad -\\frac{b}{a} = ${t(wantSum)}`),
      dm(`${v}_1 \\cdot ${v}_2 = ${par(pp, false)}^2 - ${par(ss, false)}^2 \\cdot ${mm} = ${t(prodQ)}, \\qquad \\frac{c}{a} = ${t(wantProd)}`),
      checkOk ? 'Сумма и произведение совпали. ✓' : 'Сумма или произведение не совпали — перепроверьте решение.',
    );
  } else {
    const x0 = neg(div(b, mul(q(2), a)));
    const minVal = polyEval(std, x0);
    checks.push(
      `Парабола ${im(`y = ${polyTex(std, v)}`)} направлена ветвями вверх (${im('a > 0')}), её наименьшее значение достигается при ${im(`${v} = ${t(x0)}`)}.`,
      dm(`y\\left(${t(x0)}\\right) = ${t(minVal)}`),
      minVal.n > 0n ? 'Наименьшее значение положительно, значит парабола не пересекает ось ' + im(v) + ' и корней нет. ✓' : 'Значение не положительно — перепроверьте вычисления.',
    );
    checkOk = minVal.n > 0n;
  }
  variants.push(variant('check', 'Проверка', checks));

  const exact = roots.every((r) => r.value);
  return {
    kind: 'quadratic',
    answer: roots.length === 0 ? 'действительных корней нет' : `${ans.text}${approxNote}`,
    answerTex: ans.tex,
    roots: roots.length === 0 ? 'none' : exact ? roots.map((r) => r.value as Q) : null,
    rootsExact: exact,
    variants,
    verification: checkOk ? verified(exact || roots.length === 0 ? 'Корни подставлены в исходное уравнение' : 'Корни проверены по теореме Виета') : { performed: true, method: 'local-solver', verdict: 'mismatch', note: 'Проверка не сошлась' },
  };
}
