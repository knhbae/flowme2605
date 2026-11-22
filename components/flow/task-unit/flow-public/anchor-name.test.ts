import test from 'node:test';
import assert from 'node:assert/strict';
import { anchorQuestion, readAnchorName, saveAnchorName, suggestedAnchorName } from './anchor-name';
import type { FlowStep } from '../../../../lib/flow/task-unit/flow/types';

const step = (title: string, offset: number, unit: 'day' | 'week' = 'day') => ({ title, when: { unit, offset } } as FlowStep);

test('flow-import-v1: the anchor is named after the Flow, never "기준일"', () => {
  assert.equal(suggestedAnchorName({ anchor: 'last', steps: [step('장소 예약', -63), step('돌잔치 날', 0)] }), '돌잔치 날');
  assert.equal(suggestedAnchorName({ anchor: 'last', steps: [step('준비', -7)] }), '마지막 날');
  assert.equal(suggestedAnchorName({ anchor: 'last', steps: [step('주 단위', 0, 'week')] }), '마지막 날');
  assert.equal(suggestedAnchorName({ anchor: 'first', steps: [step('첫날', 0)] }), '시작하는 날');
  assert.equal(anchorQuestion('돌잔치 날'), '돌잔치 날이 언제인가요?');
  assert.equal(anchorQuestion('여행 출발'), '여행 출발이 언제인가요?');
  assert.equal(anchorQuestion('결혼식 하루 전'), '결혼식 하루 전이 언제인가요?');
  assert.equal(anchorQuestion('이사'), '이사가 언제인가요?');
});

test('flow-import-v1: the name stays on this device and survives a broken storage', () => {
  const map = new Map<string, string>();
  const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); } };
  assert.equal(readAnchorName(storage, 'imp-1'), null);
  saveAnchorName(storage, 'imp-1', '  첫   돌잔치  ');
  assert.equal(readAnchorName(storage, 'imp-1'), '첫 돌잔치');
  const broken = { getItem: () => { throw Error('blocked'); }, setItem: () => { throw Error('blocked'); } };
  assert.doesNotThrow(() => saveAnchorName(broken, 'imp-1', 'x'));
  assert.equal(readAnchorName(broken, 'imp-1'), null);
});
