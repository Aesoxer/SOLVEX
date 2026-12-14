import { solveLocally } from '../../../shared/localSolver/solve.ts';
import type { ProviderInfo } from '../../../shared/types.ts';
import type { AiProvider, RawSolution, RawVariant, SolveInput } from '../types.ts';
import { ProviderError } from '../types.ts';

/** Built-in exact solver: no network, no key. Handles expressions, linear/quadratic equations and linear inequalities. */
export function createLocalProvider(): AiProvider {
  const info: ProviderInfo = {
    id: 'local',
    name: 'Встроенный решатель',
    available: true,
    reason: null,
    models: [],
    defaultModel: null,
    capabilities: { vision: false, json: false, maxVariants: 4, offline: true, general: false },
  };
  return {
    id: 'local',
    name: info.name,
    info: () => info,
    async solve(input: SolveInput): Promise<RawSolution> {
      if (input.task.category !== 'computational') throw new ProviderError('unsupported', 'Встроенный решатель умеет только вычисления и уравнения. Для этого задания нужен ИИ-провайдер.');
      const r = solveLocally(input.task.text);
      if (!r.ok) throw new ProviderError('unsupported', r.message);
      const s = r.solution;
      const variants: RawVariant[] = [];
      for (const slot of input.plan) {
        const v = s.variants.find((x) => x.kind === slot.kind);
        if (v) variants.push({ kind: slot.kind, title: v.title, body: v.body });
      }
      if (variants.length === 0 && s.variants[0]) variants.push({ kind: s.variants[0].kind, title: s.variants[0].title, body: s.variants[0].body });
      return { answer: s.answer, variants, selfCheck: null, warnings: [], model: null, verification: s.verification };
    },
  };
}
