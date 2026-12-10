// 바깥 연결 1단계 (STAGE1-v1 4절 6·7번): the plan link on top of every .ics memo, the receiver's 기준 날 carried after
// '#', and past steps left out of the file. Synthetic fixtures only.
import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildPublicV14Calendar,
  publicV14HashDate,
  publicV14PlanLink,
} from '../../../../lib/flow/task-unit/flow/public-v14';
import { descriptions, flow, loadPublicV14Page, PLAN_URL, unfold } from './ext-s1-fixture';

const { PublicV14Page } = loadPublicV14Page();

test('.ics memo starts with the plan link; the 기준 날 rides after # and the 출처 line stays below', () => {
  const cal = buildPublicV14Calendar(flow, { m1: '2027-03-14' }, '2026-12-10', { planUrl: PLAN_URL });
  assert.equal(cal.eventCount, 3);
  const memos = descriptions(cal.text);
  assert.equal(memos.length, 3);
  for (const memo of memos) {
    const lines = memo.split('\n');
    assert.equal(lines[0], '돌잔치 준비 8주 · 계획 다시 보기');
    // v1.2 F3: the link also says how many events this file holds (c=), for the way back.
    assert.equal(lines[1], PLAN_URL + '#d=2027-03-14&c=3&v=00000000');
    assert.equal(lines.at(-1), 'https://example.com/original-video');
  }
  assert.equal(publicV14PlanLink(PLAN_URL + '#old', flow, { m1: null }), PLAN_URL);
  // Codex 5f749037 FIX 2: two independent 기준 날 both ride along.
  assert.equal(publicV14PlanLink(PLAN_URL, { ...flow, anchors: [...flow.anchors!, { key: 'm2', label: '둘째 날' }] },
    { m1: '2027-03-14', m2: '2027-04-01' }), PLAN_URL + '#d=2027-03-14.2027-04-01&v=00000000');
  // Without a plan address (a draft preview) the memo is as before.
  const plain = descriptions(buildPublicV14Calendar(flow, { m1: '2027-03-14' }, '2026-12-10').text);
  assert.ok(plain.every(memo => !memo.includes('계획 다시 보기')));
});

test('#d= fills the one 기준 날 only for a real date on a one-기준-날 Flow', () => {
  assert.deepEqual(publicV14HashDate('#d=2027-03-14', flow), { key: 'm1', date: '2027-03-14' });
  for (const bad of ['', '#d=2027-3-14', '#d=2027-02-30', '#d=2027-03-14&x=1', '#x=2027-03-14'])
    assert.equal(publicV14HashDate(bad, flow), null, bad);
  assert.equal(publicV14HashDate('#d=2027-03-14', { anchors: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }] }), null);
  assert.equal(publicV14HashDate('#d=2027-03-14', { anchors: undefined }), null);
});

test('past steps stay out of the .ics and the page says how many', () => {
  const today = '2027-02-01'; // 장소 예약 (1/17) is past; 초대 문자 (2/21) and 케이크 (3/13) are ahead
  const cal = buildPublicV14Calendar(flow, { m1: '2027-03-14' }, today, { planUrl: PLAN_URL });
  assert.equal(cal.eventCount, 2);
  assert.equal(cal.omittedPast, 1);
  assert.equal(cal.pastNotice, '이미 지난 1개는 캘린더에 넣지 않아요');
  assert.equal(unfold(cal.text).includes('장소 예약'), false);
  assert.equal(cal.omittedNotice, null);

  const allPast = buildPublicV14Calendar(flow, { m1: '2027-03-14' }, '2027-04-01');
  assert.equal(allPast.eventCount, 0);
  assert.equal(allPast.pastNotice, '이미 지난 3개는 캘린더에 넣지 않아요');
  assert.equal(allPast.omittedNotice, null);

  const html = renderToStaticMarkup(React.createElement(PublicV14Page, { flow, today, initialDates: { m1: '2027-03-14' } }));
  assert.ok(html.replace(/<!-- -->/g, '').includes('이미 지난 1개는 캘린더에 넣지 않아요'));
  const none = renderToStaticMarkup(React.createElement(PublicV14Page, { flow, today: '2026-12-10', initialDates: { m1: '2027-03-14' } }));
  assert.equal(none.includes('data-v14-ics-past'), false);
});
