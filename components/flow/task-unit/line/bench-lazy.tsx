'use client';
// G-02 (today2 r1): the line bench (/alpha/tu?bench=, development and test stages only) is its own chunk. The page's server
// code refers to this wrapper, so the /alpha first load no longer carries the bench. React.lazy, not next/dynamic: the
// latter brings its own loader code onto the first load.
import { createElement, lazy, Suspense } from 'react';

const Bench = lazy(() => import('./bench'));
export default function TuBench(props: { count: number }) {
  return createElement(Suspense, { fallback: null }, createElement(Bench, props));
}
