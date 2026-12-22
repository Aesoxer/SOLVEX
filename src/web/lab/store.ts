import { mine } from '../lib/scope.ts';

/** Small memory of the «Интерактив» tools (a record, the last choice): per person, like everything else the app keeps (see lib/scope.ts). Private mode or blocked storage: the tool still works, it just forgets. */
export const labStore = {
  get(key: string): string | null {
    return mine.get(key);
  },
  set(key: string, value: string): void {
    mine.set(key, value);
  },
};
