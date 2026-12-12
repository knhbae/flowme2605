import assert from 'node:assert/strict';
import test from 'node:test';
import { hasPii } from './loopa';
import { hasReviewContact, reviewContacts, stripReviewContacts } from './review-contact';

const matches = (text: string) => reviewContacts(text).map(({ start, end }) => text.slice(start, end));

test('D2 highlights the phone, email or Kakao contact only, including repeated matches', () => {
  for (const contact of [
    '010-1234-5678', '01012345678', '02 123 4567', '031.1234.5678', '+82 10 1234 5678', '010 - 1234 - 5678',
    'qa+note@example.org', '카톡 qa_123', '카톡아이디: qa-123', '카톡 ID：@test.user',
    '카카오:qa_123', '카카오톡 아이디 abc123', '카카오id tester12', '카톡 qa',
  ]) {
    const text = '막힘 🙂 ' + contact + ' 또는 ' + contact + ' 끝';
    assert.deepEqual(matches(text), [contact, contact]);
    assert.equal(stripReviewContacts(text), '막힘 🙂 또는 끝');
  }
});

test('D2 stays locked until every match is gone and removes overlapping spans once', () => {
  const text = '둘째 날 010-1234-5678 카톡 test@example.org 쉬었어요';
  assert.deepEqual(matches(text), ['010-1234-5678', '카톡 test@example.org']);
  assert.ok(hasReviewContact(text.replace('010-1234-5678', '')));
  assert.ok(hasReviewContact(text.replace('카톡 test@example.org', '')));
  assert.equal(stripReviewContacts(text), '둘째 날 쉬었어요');
  assert.equal(hasReviewContact(stripReviewContacts(text)), false);
  assert.equal(stripReviewContacts('카톡 user_123 말고 user_123'), '말고 user_123');
});

test('D2 leaves dates, pages, addresses, links, unrelated IDs and maker warnings alone', () => {
  for (const text of [
    '3주차 12-14쪽', '2026-12-12 12:30', '2026.12.12', '20261212', '12월 14일',
    '카카오톡으로 보냈어요', '카톡 아이디를 확인', '카톡 설명 뒤 user_123', 'user_123', '카카오 ID',
    '카톡 2026-12-12', '카카오 12-14쪽',
    '강남대로 123', '행복동 101호', 'https://example.org', '@user_123', '라인 user_123', '110-123-4567890',
  ]) assert.equal(hasReviewContact(text), false, text);
  for (const text of ['강남대로 123', '행복동 101호', 'https://example.org', '@user_123']) {
    assert.equal(hasPii(text), true, 'the maker warning still applies to ' + text);
  }
});
