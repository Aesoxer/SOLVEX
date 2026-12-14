import { useEffect, useState } from 'react';
import type { Textbook } from '../../shared/types.ts';
import { api } from './api.ts';

const cache = new Map<string, Textbook | null>();
const pending = new Map<string, Promise<Textbook | null>>();

export function getBook(id: string): Promise<Textbook | null> {
  if (cache.has(id)) return Promise.resolve(cache.get(id) ?? null);
  let p = pending.get(id);
  if (!p) {
    p = api
      .textbook(id)
      .then((r) => {
        cache.set(id, r.textbook);
        return r.textbook;
      })
      .catch((e: unknown) => {
        if ((e as { status?: number }).status === 404) cache.set(id, null);
        return null;
      })
      .finally(() => pending.delete(id));
    pending.set(id, p);
  }
  return p;
}

export const cachedBook = (id: string): Textbook | null | undefined => cache.get(id);
export const rememberBooks = (books: readonly Textbook[]): void => books.forEach((b) => cache.set(b.id, b));

/** Loads textbooks by id (a few requests in parallel); missing ones are skipped. */
export function useBooks(ids: readonly string[]): Textbook[] {
  const key = ids.join('|');
  const [books, setBooks] = useState<Textbook[]>(() => ids.map((i) => cache.get(i)).filter((b): b is Textbook => !!b));
  useEffect(() => {
    let live = true;
    void Promise.all(ids.map((i) => getBook(i))).then((list) => {
      if (live) setBooks(list.filter((b): b is Textbook => !!b));
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return books;
}
