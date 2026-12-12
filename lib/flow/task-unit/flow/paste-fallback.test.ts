import assert from 'node:assert/strict';
import test from 'node:test';
import { pastedV14Read } from './paste-v14';

test('numbered paste explains both limits, a 500-step plan and plain prose keep their paths', () => {
  const plan = (n: number) => ['● 여행', ...Array.from({length: n}, (_,i) => (i+1) + '. 짐 꾸리기 ' + i)].join('\n');
  const long = pastedV14Read(plan(2499));
  assert.equal(long.draft, null);
  assert.match(long.notice ?? '', /2,000줄/);
  assert.match(long.notice ?? '', /500단계/);
  assert.match(pastedV14Read(plan(501)).notice ?? '', /500단계/);
  assert.equal(pastedV14Read(plan(500)).draft?.steps.length, 500);
  assert.equal(pastedV14Read('일반 메모').notice, undefined);
});

test('a video with no usable steps explains why, a real task alongside chapters still previews', () => {
  const chapters = '● 캠핑\n00:00 인트로\n00:45 텐트 고르기\n05:30 침낭과 매트';
  const read = pastedV14Read(chapters);
  assert.equal(read.draft, null);
  assert.match(read.notice ?? '', /챕터/);
  const mixed = pastedV14Read(chapters + '\n장비 빌리기');
  assert.equal(mixed.notice, undefined);
  assert.deepEqual(mixed.draft?.steps.map(s => s.title), ['장비 빌리기']);
});
