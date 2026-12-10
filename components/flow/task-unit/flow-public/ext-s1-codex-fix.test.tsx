// Codex 1차 (12/10, codex-qa-folder-ext-20261210.md) FIX 1-3 on 5f749037: the version stays with the way back and the memo
// link and a fit from another version is dropped with a note; every independent 기준 날 rides in the hash; a repeat that
// ended before today stays out of the calendar file. Synthetic Flows only.
import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildPublicV14Calendar, formatV14ShortDate, publicV14FitHash, publicV14HashDates } from '../../../../lib/flow/task-unit/flow/public-v14';
import { publicFitVersion, publicPlaceQuery, publicReturnPlace } from '../../../../lib/flow/task-unit/flow/public-fit';
import type { FlowPublicV14 } from '../../../../lib/flow/task-unit/flow/types';
import { flow, FLOW_ID, loadPublicV14Page, step, VERSION_ID } from './ext-s1-fixture';

const { PublicV14Page, STALE_FIT_NOTE } = loadPublicV14Page();
const TODAY = '2026-12-10';
const PHONE = 'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36';
const render = (f: FlowPublicV14, hash: string) =>
  renderToStaticMarkup(React.createElement(PublicV14Page, { flow: f, today: TODAY, userAgent: PHONE, initialHash: hash })).replace(/<!-- -->/g, '');
const OTHER = 'fver-0a1b2c3d-0000-4000-8000-0000000e5101';

test('FIX 1: ?version=으로 연 페이지는 로그인 복귀·메모 링크가 그 판으로 돌아오고, 다른 판의 맞춤은 버리고 알린다', () => {
  assert.equal(publicPlaceQuery('?version=' + VERSION_ID), '?version=' + VERSION_ID);
  assert.equal(publicPlaceQuery('?version=' + VERSION_ID + '&utm=x'), '?version=' + VERSION_ID);
  assert.equal(publicPlaceQuery('?version=fver-bad'), '');
  assert.equal(publicPlaceQuery(''), '');
  assert.equal(publicReturnPlace('/f/' + FLOW_ID + '?version=' + VERSION_ID + '#d=2027-03-14&i=1&v=00000000'), true);
  assert.equal(publicReturnPlace('/alpha/f/' + FLOW_ID + '?version=' + VERSION_ID), true);
  // With 부탁 링크 merged: the ask mark rides after the version (the order publicPlaceQuery writes), or alone.
  assert.equal(publicPlaceQuery('?ask=1&version=' + VERSION_ID + '&x=1', true), '?version=' + VERSION_ID + '&ask=1');
  assert.equal(publicPlaceQuery('?ask=1', false), '', 'the ask mark comes from the page, not the address');
  assert.equal(publicReturnPlace('/f/' + FLOW_ID + '?version=' + VERSION_ID + '&ask=1#d=2027-03-14&i=1'), true);
  assert.equal(publicReturnPlace('/f/' + FLOW_ID + '?ask=1'), true);
  assert.equal(publicReturnPlace('/f/' + FLOW_ID + '?ask=1&version=' + VERSION_ID), false);
  for (const bad of ['/f/' + FLOW_ID + '?version=fver-bad', '/f/' + FLOW_ID + '?other=1', '/f/' + FLOW_ID + '?version=' + VERSION_ID + '&x=1'])
    assert.equal(publicReturnPlace(bad), false, bad);
  // The hash names its version; a page on that version takes it all.
  assert.equal(publicFitVersion(VERSION_ID), '00000000');
  const same = render(flow, '#d=2027-03-14&off=1&v=00000000');
  assert.ok(same.includes(formatV14ShortDate('2027-03-14')), 'date filled');
  assert.ok(!same.includes(STALE_FIT_NOTE));
  // Another version (a new 판 was published, or a ?version= link to an older one): the date and lines go, a note says so.
  const stale = render({ ...flow, versionId: OTHER }, '#d=2027-03-14&off=1&v=00000000');
  assert.ok(stale.includes(STALE_FIT_NOTE));
  assert.ok(!stale.includes(formatV14ShortDate('2027-03-14')), 'date not filled');
  assert.equal(render({ ...flow, versionId: OTHER }, '#d=2027-03-14&off=1&v=00000000').includes('data-v14-step-off'), render(flow, '').includes('data-v14-step-off'));
  // An older address without 'v' is taken as it is.
  assert.ok(render({ ...flow, versionId: OTHER }, '#d=2027-03-14').includes(formatV14ShortDate('2027-03-14')));
});

test('FIX 2: 독립 기준 날이 둘이면 날짜 둘 다 해시에 남고, 돌아오면 둘 다 채워진다', () => {
  const two: FlowPublicV14 = {
    ...flow,
    anchors: [{ key: 'm1', label: '돌잔치 날' }, { key: 'm2', label: '사진 찍는 날' }],
    steps: [step('s-a', '장소 예약', -56), step('s-b', '스튜디오 예약', -14, { anchorKey: 'm2' })],
  };
  const hash = publicV14FitHash(two, { m1: '2027-03-14', m2: '2027-04-01' }, { steps: new Set(['s-a']), sections: new Set() });
  assert.equal(hash, '#d=2027-03-14.2027-04-01&off=1&v=00000000');
  assert.deepEqual(publicV14HashDates(hash, two), [{ key: 'm1', date: '2027-03-14' }, { key: 'm2', date: '2027-04-01' }]);
  assert.equal(publicV14FitHash(two, { m1: null, m2: '2027-04-01' }), '#d=_.2027-04-01&v=00000000');
  const back = render(two, hash);
  assert.ok(back.includes(formatV14ShortDate('2027-03-14')) && back.includes(formatV14ShortDate('2027-04-01')), 'both dates back');
  // A chained 기준 날 is counted, not carried.
  const chained: FlowPublicV14 = { ...two, anchors: [{ key: 'm1', label: '돌잔치 날' }, { key: 'm2', label: '사진', base: { key: 'm1', months: 0, days: 7 } }] };
  assert.equal(publicV14FitHash(chained, { m1: '2027-03-14' }), '#d=2027-03-14&v=00000000');
});

test('FIX 3: 오늘 전에 끝난 반복은 캘린더 파일에서 빠지고 지난 일정으로 센다; 아직 이어지는 반복은 그대로', () => {
  const rep = (repeat: object) => ({ ...flow, steps: [step('s-r', '물 주기', -10, { repeat } as never)] });
  const ended = buildPublicV14Calendar(rep({ count: 2, untilOffset: null, rule: { freq: 'daily', interval: 1 } }), { m1: '2026-12-05' }, TODAY);
  assert.equal(ended.eventCount, 0);
  assert.equal(ended.omittedPast, 1);
  assert.ok(!ended.text.includes('BEGIN:VEVENT'));
  const until = buildPublicV14Calendar(rep({ count: null, untilOffset: -9, rule: { freq: 'daily', interval: 1 } }), { m1: '2026-12-05' }, TODAY);
  assert.equal(until.eventCount, 0);
  assert.equal(until.omittedPast, 1);
  const going = buildPublicV14Calendar(rep({ count: null, untilOffset: 10, rule: { freq: 'daily', interval: 1 } }), { m1: '2026-12-05' }, TODAY);
  assert.equal(going.eventCount, 1);
  assert.equal(going.omittedPast, 0);
  // Ends exactly today: still has today, so it stays.
  const today = buildPublicV14Calendar(rep({ count: null, untilOffset: 5, rule: { freq: 'daily', interval: 1 } }), { m1: '2026-12-05' }, TODAY);
  assert.equal(today.eventCount, 1);
});
