'use client';
// fix2 (12/8 Codex closure P1, reply66): one rule for a part loaded on first use (G-02: kept out of the first screen's code).
// Loading it never takes the screen down. It is asked for ahead (preload, when the screen that may need it opens); when it
// still cannot come, its place says '연결이 없어 지금은 열 수 없어요 · 다시' and [다시] asks again. Nothing typed or pasted
// is touched. React.lazy is not used for these parts: a lazy part that failed once throws to the whole screen and stays failed.
import { useEffect, useState, type ReactNode } from 'react';

export const CHUNK_FAILED = '연결이 없어 지금은 열 수 없어요';

export type Chunk<T> = {
  /** The module; a failed load is asked again on the next call. */
  get(): Promise<T>;
  /** The module when it is already here. */
  now(): T | null;
  /** get() ahead of need; a failure here is quiet (the place shows it when the part is wanted). */
  preload(): void;
};

export function chunk<T>(load: () => Promise<T>): Chunk<T> {
  let value: T | null = null, pending: Promise<T> | null = null;
  const get = () => pending ?? (pending = load().then(m => (value = m), e => { pending = null; throw e; }));
  return { get, now: () => value, preload: () => { get().catch(() => {}); } };
}

/** The part once its chunk is here (`render`); meanwhile `waiting`; when it cannot come, the 다시 line in its place. */
export function ChunkPart<T>({ chunk: part, render, waiting = null }: { chunk: Chunk<T>; render: (m: T) => ReactNode; waiting?: ReactNode }) {
  const [m, setM] = useState<T | null>(part.now);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (m || failed) return;
    let live = true;
    part.get().then(v => { if (live) setM(() => v); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [part, m, failed]);
  if (m) return render(m);
  if (failed) return <p role="alert" data-chunk-failed="">{CHUNK_FAILED} · <button type="button" data-chunk-retry="" onClick={() => setFailed(false)}>다시</button></p>;
  return waiting;
}
