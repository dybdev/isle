/**
 * Tiny persisted store on localStorage. The island, dock and settings windows share one
 * origin, so a change made in one window reaches the others through the `storage` event.
 */
import { useSyncExternalStore } from 'react';

export interface Store<T> {
  get: () => T;
  set: (next: T | ((prev: T) => T)) => void;
  use: () => T;
}

export function createStore<T>(key: string, parse: (raw: unknown) => T): Store<T> {
  const read = (): T => {
    try {
      return parse(JSON.parse(localStorage.getItem(key) ?? 'null'));
    } catch {
      return parse(null);
    }
  };

  let current = read();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());

  window.addEventListener('storage', (e) => {
    if (e.key === key) {
      current = read();
      notify();
    }
  });

  const set = (next: T | ((prev: T) => T)) => {
    current = typeof next === 'function' ? (next as (prev: T) => T)(current) : next;
    try {
      localStorage.setItem(key, JSON.stringify(current));
    } catch {
      /* storage blocked: keep the in-memory value */
    }
    notify();
  };

  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  };

  return {
    get: () => current,
    set,
    use: () => useSyncExternalStore(subscribe, () => current),
  };
}

export const pick = <T,>(value: unknown, ok: (v: unknown) => v is T, fallback: T): T => (ok(value) ? value : fallback);
export const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const isStr = (v: unknown): v is string => typeof v === 'string';
