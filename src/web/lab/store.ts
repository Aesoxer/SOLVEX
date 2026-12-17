/** Small per-device memory of the «Интерактив» tools (a record, the last choice). Private mode or blocked storage: the tool still works, it just forgets. */
export const labStore = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* ignore */
    }
  },
};
