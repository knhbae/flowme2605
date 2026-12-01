import assert from 'node:assert/strict';
import test from 'node:test';
import { FIXED_ANCHOR_WORDS, anchorIsFixed, planAnchorName } from './anchor-fixed';

test('생일 · 출생 · 태어난 날 · 돌: the anchor cannot move', () => {
  for (const name of ['아기 생일', '생일', '엄마 생일', '출생일', '출생신고 기준일', '태어난 날', '태어난날', '아기 돌', '첫돌', '돌', '돌잔치 날', '돌날'])
    assert.equal(anchorIsFixed(name), true, name);
});

test('이사 · 대회 · 시작하는 날 and words that only start with 돌: the anchor can move', () => {
  for (const name of ['이사 날', '대회 날', '시작하는 날', '마지막 날', '입학식 날', '돌봄교실 시작일', '돌아오는 날', '돌잔치준비물', '', null, undefined])
    assert.equal(anchorIsFixed(name), false, String(name));
});

test('the words live in one list', () => {
  assert.deepEqual([...FIXED_ANCHOR_WORDS.anywhere], ['생일', '출생', '태어난날']);
  assert.deepEqual([...FIXED_ANCHOR_WORDS.whole], ['돌', '첫돌', '돌날', '돌잔치']);
});

test('planAnchorName reads the 기준 날 line of a plan text', () => {
  assert.equal(planAnchorName('영유아 예방접종\r\n기준 날: 아기 생일\r\n\r\n  1차 접종'), '아기 생일');
  assert.equal(planAnchorName('이사 준비\n기준 날：이사 날 \n'), '이사 날');
  assert.equal(planAnchorName('걷기\n기준 날\n  걷기'), null);
  assert.equal(planAnchorName(null), null);
});
