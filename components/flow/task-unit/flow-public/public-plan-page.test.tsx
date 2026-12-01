import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import catalog from '../../../../lib/flow/task-unit/authoring/catalog-v62.json';
import type { CatalogItem } from '../../../../lib/flow/task-unit/authoring/catalog';
import { exampleInfo } from '../../../../lib/flow/task-unit/flow/public-examples';
import { buildPlanView } from '../../../../lib/flow/task-unit/authoring/plan-view';

const req = createRequire(__filename); req.extensions['.css'] = (m) => { m.exports = {}; };
(globalThis as { React?: typeof React }).React = React;
const { PublicPlanPage, TaskDetails } = req('./PublicPlanPage') as typeof import('./PublicPlanPage');
const items = catalog as CatalogItem[];

function page(id: string, anchor: string | null = null) {
  const item = items.find((x) => x.id === id)!;
  return renderToStaticMarkup(React.createElement(PublicPlanPage, { text: item.text, info: exampleInfo(item, 142), config: null, today: '2026-11-24',
    initialAnchor: anchor, onPut: async () => 'handoff' as const }));
}
const taps = (html: string) => (html.match(/<(button|a) /g) ?? []).length;

test('first screen: 8 · 6 · 8 · 6 things to press (v4.2 table: 입학 · 걷기 · 차 정비 · 이사, + 내 폴더로 가져오기 of Flow 흐름 v1)', () => {
  assert.deepEqual(['C-01', 'v6-walk3', 'C-21', 'v6-move'].map((id) => taps(page(id))), [8, 6, 8, 6]);
});

test('Flow 흐름 v1 4번: 내 날짜 넣어 보기 under the title, asked by the anchor name; past steps come to today; 가져오기 at the bottom', () => {
  const html = page('C-01');
  assert.ok(html.includes('내 날짜 넣어 보기') && html.includes('입학식 날이 언제인가요?'), 'asked by the anchor, not a step');
  assert.match(html, /id="public-try-date" type="date" value=""/);
  assert.ok(html.indexOf('data-public-try=""') < html.indexOf('aria-label="단계 순서"'), 'above the steps');
  assert.match(html, /data-public-take="">내 폴더로 가져오기</);
  assert.ok(html.indexOf('data-public-take') < html.indexOf('data-public-next'), '가져오기 first, 자세히 보기 under it');
  assert.ok(!html.includes('가져오면 오늘로 와요'), 'nothing is past before a date is put in');
  const dated = page('C-01', '2026-12-20');
  assert.match(dated, /id="public-try-date" type="date" value="2026-12-20"/);
  assert.ok(dated.includes('이미 지난 날이라 가져오면 오늘로 와요'), 'the 3개월 전 step is over');
  assert.ok(page('v6-walk3').includes('시작하는 날이 언제인가요?'));
  assert.ok(!page('v6-move').includes('data-public-try'), 'a plan without dates asks for none');
});

test('first screen: relative timeline, 선택 단계 apart, 확인 필요 opens 출처와 주의, 72×45 picture drawn whole', () => {
  const html = page('C-01');
  assert.match(html, /data-public-timeline="relative"/);
  for (const words of ['3개월 전', '4~2주 전', '1주 전~당일', '입학식', '선택 단계', '돌봄교실·방과후 신청할 때', '3개월 · 할 일 9개 · 해 본 사람 142명', '내 날짜로 보기'])
    assert.ok(html.includes(words), words);
  assert.ok(!/D-\d|>오늘<|지금|지남/.test(html), 'no D-, 오늘, 지금 or 지남 before a date is put in');
  assert.match(html, /aria-haspopup="dialog" data-public-check="">학교별 확인 필요</);
  assert.match(html, /<svg viewBox="0 0 320 200" preserveAspectRatio="xMidYMid meet" role="img" aria-label="책가방과 실내화"/);
  assert.ok(html.indexOf('aria-label="단계 순서"') < html.indexOf('aria-label="선택 단계"'), 'screen readers: steps, then 선택 단계');
});

test('?anchor= opens with the date in: real days, D-, 오늘 and the button names the date', () => {
  const html = page('C-01', '2027-03-02');
  assert.match(html, /data-public-timeline="dated"/);
  for (const words of ['12/1~12/31', 'D-91', '>오늘<', '3/2 입학식', '입학식 3/2 기준으로 보기']) assert.ok(html.includes(words), words);
  const walk = page('v6-walk3', '2026-11-30');
  assert.ok(walk.indexOf('>오늘<') < walk.indexOf('11/30 시작') && walk.includes('11/30 시작으로 보기'));
});

test('Codex 24e P2: 주 안에 아무 때나 opens with no 시각 or 알림, as 계획 만들기; 요일 정하기 brings them back', () => {
  const text = ['주 3회 걷기 6주', '기준 날: 시작하는 날', '', '1~2주차 · 가볍게 걷기', '  주 3회 저녁 30분 걷기', '    시각: 19:30~20:00', '    알림: 10분 전',
    '    준비물: 편한 운동화', '    주의: 대화가 가능한 속도'].join('\n');
  const task = buildPlanView(text, { today: '2026-11-24', anchorDate: null, on: [], picks: {} }).phases[0].tasks[0];
  assert.equal(task.when.kind, 'weekly');
  const any = renderToStaticMarkup(React.createElement(TaskDetails, { task: { ...task, weekdays: [] } }));
  assert.ok(!any.includes('19:30') && !any.includes('알림') && !any.includes('10분 전'), any);
  assert.ok(any.includes('편한 운동화') && any.includes('대화가 가능한 속도'), 'the other details stay');
  const days = renderToStaticMarkup(React.createElement(TaskDetails, { task: { ...task, weekdays: [1, 3, 5] } }));
  assert.ok(days.includes('19:30~20:00') && days.includes('10분 전'), days);
});
