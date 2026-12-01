import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractLinks, mayHaveLink, safeHttpHref } from './memo-links';

const hrefs = (text: string) => extractLinks(text).map(l => l.href);

test('메모 속 링크: http/https만, 한국어 글 사이에서도 주소만', () => {
  assert.deepEqual(hrefs('과제 제출은 https://eclass.school.ac.kr/course/12 에서 하고 자료는 http://drive.google.com/x 봐'), [
    'https://eclass.school.ac.kr/course/12', 'http://drive.google.com/x',
  ]);
  // Korean glued right after the address is not part of it.
  assert.deepEqual(hrefs('자세한 건https://youtu.be/abc123에서 확인'), ['https://youtu.be/abc123']);
  assert.deepEqual(hrefs('링크:https://a.com/b?x=1&y=2#top 끝'), ['https://a.com/b?x=1&y=2#top']);
  assert.deepEqual(hrefs('주소 없음, 그냥 메모'), []);
  assert.deepEqual(extractLinks(null), []);
});

test('메모 속 링크: javascript:, data:, file:, 붙은 글자 뒤 주소는 열지 않는다', () => {
  assert.deepEqual(hrefs('javascript:alert(1) data:text/html,<b>x</b> file:///C:/a.txt ftp://a.com/x'), []);
  assert.deepEqual(hrefs('xhttps://evil.com 그리고 nohttp://a.com'), []);
  assert.equal(safeHttpHref('javascript:alert(1)'), null);
  assert.equal(safeHttpHref('data:text/html,hi'), null);
  assert.equal(safeHttpHref('https://a.com/x'), 'https://a.com/x');
  assert.equal(safeHttpHref('https://nodot'), null);
});

test('메모 속 링크: 끝의 문장부호는 떼고, 짝 맞는 괄호는 둔다', () => {
  assert.deepEqual(hrefs('여기 봐요 https://a.com/page.'), ['https://a.com/page']);
  assert.deepEqual(hrefs('정말요? https://a.com/q?x=1!?'), ['https://a.com/q?x=1']);
  assert.deepEqual(hrefs('(자료: https://a.com/doc)'), ['https://a.com/doc']);
  assert.deepEqual(hrefs('"https://a.com/quote"'), ['https://a.com/quote']);
  assert.deepEqual(hrefs('https://en.wikipedia.org/wiki/Seoul_(city), 참고'), ['https://en.wikipedia.org/wiki/Seoul_(city)']);
  assert.deepEqual(hrefs('<https://a.com/angle>'), ['https://a.com/angle']);
  assert.deepEqual(hrefs('[https://a.com/sq]'), ['https://a.com/sq']);
});

test('메모 속 링크: 같은 주소는 한 번만, 쓴 순서대로, 짧은 이름', () => {
  const links = extractLinks('https://www.a.com/x 다시 https://www.a.com/x, 그리고 https://b.com\nhttps://www.a.com/x.');
  assert.deepEqual(links.map(l => l.href), ['https://www.a.com/x', 'https://b.com/']);
  assert.deepEqual(links.map(l => l.host), ['a.com', 'b.com']);
  assert.deepEqual(links.map(l => l.label), ['a.com/x', 'b.com']);
  const long = extractLinks('https://docs.example.com/very/long/path/that/keeps/going')[0];
  assert.ok(long.label.length <= 32 && long.label.endsWith('…'));
  assert.equal(mayHaveLink('글 https://a.com'), true);
  assert.equal(mayHaveLink('글만'), false);
});
