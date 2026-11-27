'use client';
import { createElement, lazy, Suspense, useState, type ComponentProps, type ComponentType, type ReactNode } from 'react';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyBarrel<T extends Record<string, ComponentType<any>>>(load: () => Promise<T>) {
  let cache: T | null = null;
  let pending: Promise<T> | null = null;
  const get = () => pending ?? (pending = load().then(m => (cache = m), e => { pending = null; throw e; }));
  return function part<K extends keyof T>(key: K, fallback: ReactNode = null) {
    const Part = lazy(() => get().then(m => ({ default: m[key] as ComponentType<object> })));
    return function LazyPart(p: ComponentProps<T[K]>) {
      const [Comp] = useState(() => (cache ? (cache[key] as ComponentType<object>) : null));
      return Comp ? createElement(Comp, p as object) : createElement(Suspense, { fallback }, createElement(Part, p as object));
    };
  };
}
