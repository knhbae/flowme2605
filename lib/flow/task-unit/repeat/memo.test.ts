import assert from 'node:assert/strict';
import test from 'node:test';
import { detachedMemo, roundMemos } from './memo';
import { occurrenceThisOnlyDiff, promoteConfirmInfo } from './edit-model';
import type { TuOccurrence, TuRepeat } from '../model/types';

const series = (memo: string | null) => ({ memo }) as Pick<TuRepeat, 'memo'>;
const occ = (memo: string | null, over: Partial<TuOccurrence> = {}) => ({ memo, status: 'open', deleted_at: null, ...over }) as TuOccurrence;

test("답 8: the series memo is '모든 회차', a round's memo is an added '이번만' note", () => {
  assert.deepEqual(roundMemos(series('우산 챙기기'), occ('오늘은 2층 회의실')), { all: '우산 챙기기', once: '오늘은 2층 회의실' });
  assert.deepEqual(roundMemos(series('우산 챙기기'), null), { all: '우산 챙기기', once: null }, 'no round row: the series memo alone');
  assert.deepEqual(roundMemos(series(null), occ('  ')), { all: null, once: null }, 'blank is nothing');
  assert.deepEqual(roundMemos(series('a'), occ('b', { status: 'detached' })), { all: 'a', once: null }, 'a detached round lives on as a task');
  assert.deepEqual(roundMemos(series('a'), occ('b', { deleted_at: '2026-12-01T00:00:00Z' })), { all: 'a', once: null });
});

test('a round moved off as a task keeps both memos, the series one first', () => {
  assert.equal(detachedMemo(series('우산 챙기기'), occ('2층 회의실')), '우산 챙기기\n2층 회의실');
  assert.equal(detachedMemo(series(null), occ('2층 회의실')), '2층 회의실');
  assert.equal(detachedMemo(series('우산'), null), '우산');
  assert.equal(detachedMemo(series(null), null), null);
  assert.throws(() => detachedMemo(series('a'.repeat(15_000)), occ('b'.repeat(15_000))), RangeError, 'refused, never clipped (Codex a2a38062 FIX 3)');
});

test("a round's memo is no longer a this-only change and never goes forward with 앞으로 모두에 적용", () => {
  const s = { title: '물 마시기', time: null, memo: '우산', rule: { freq: 'daily' } } as unknown as TuRepeat;
  const o = { title_snapshot: '물 마시기', time: null, memo: '오늘만 메모', status: 'open', deleted_at: null } as unknown as TuOccurrence;
  const diff = occurrenceThisOnlyDiff(s, o);
  assert.equal(diff.memo, false);
  assert.equal(diff.hasAny, false);
  assert.equal(promoteConfirmInfo(s, '2026-12-05', o).memoOption, null);
});
