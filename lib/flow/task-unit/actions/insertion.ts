import { newOpId } from '../model/ids';
import { keyBetween } from '../model/sort-key';
import type { TuOp } from '../model/ops';
import type { TuTask } from '../model/types';

/** Allocate from the middle outward so a large paste does not exhaust short keys. */
export function keysInside(count: number, before: string | null, after: string | null, suffix: string): string[] | null {
  if (!count) return [];
  const middle = keyBetween(before, after, suffix);
  if (middle === null) return null;
  const half = Math.floor(count / 2);
  const left = keysInside(half, before, middle, suffix);
  const right = keysInside(count - half - 1, middle, after, suffix);
  return left && right ? [...left, middle, ...right] : null;
}

/**
 * `keep` (the folder page's lines, 12/7 Codex QA P1): no neighbor's key is rewritten. A neighbor leaving no room before it
 * (the same key, or none in between) is passed instead, so the new rows land right after it; `passed` counts those.
 */
export function keysKeeping(count: number, before: string | null, following: readonly TuTask[], suffix: string) {
  let low = before;
  for (let passed = 0; ; passed++) {
    const next = following[passed]?.sort_key ?? null;
    const keys = keysInside(count, low, next, suffix);
    if (keys) return {keys, passed};
    if (next === null) throw new RangeError('이 자리에 줄을 더 넣을 수 없습니다.');
    if (low === null || next > low) low = next;
  }
}

/** `passed` (keep only, 12/8 QA r2 P2-3): how many of `following` the keys went past, so a screen can show the rows there. */
export function insertionKeys(count: number, before: string | null, following: readonly TuTask[], suffix: string, keep = false):
  {keys: string[]; reorder: TuOp[]; passed: number} {
  if (keep) { const kept = keysKeeping(count, before, following, suffix); return {keys: kept.keys, reorder: [], passed: kept.passed}; }
  // Equal keys can be produced concurrently. Move only as many following neighbors as necessary.
  let displaced = 0;
  for (;;) {
    const keys = keysInside(count + displaced, before, following[displaced]?.sort_key ?? null, suffix);
    if (keys) {
      const reorder: TuOp[] = following.slice(0, displaced).map((row, i) => ({
        kind: 'task.set', group: 'order', id: row.id, base: row.seq, at: Date.now(), opId: newOpId(),
        value: {sort_key: keys[count + i]},
      }));
      return {keys: keys.slice(0, count), reorder, passed: 0};
    }
    if (displaced === following.length) throw new RangeError('이 자리에 줄을 더 넣을 수 없습니다.');
    displaced++;
  }
}
