import { useState } from 'react';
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

/** A choice that is still there the next time the tool is opened. */
export function useRemembered<T extends string>(key: string, allowed: readonly T[], first: T): [T, (v: string) => void] {
  const [value, setValue] = useState<T>(() => {
    const saved = labStore.get(key) as T | null;
    return saved && allowed.includes(saved) ? saved : first;
  });
  return [
    value,
    (next) => {
      setValue(next as T);
      labStore.set(key, next);
    },
  ];
}
