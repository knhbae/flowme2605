import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import catalog from '../../../../lib/flow/task-unit/authoring/catalog-v62.json';
import type { CatalogItem } from '../../../../lib/flow/task-unit/authoring/catalog';
import { exampleInfo } from '../../../../lib/flow/task-unit/flow/public-examples';

const req = createRequire(__filename); req.extensions['.css'] = (m) => { m.exports = {}; };
(globalThis as { React?: typeof React }).React = React;
const { PublicPlanPage } = req('./PublicPlanPage') as typeof import('./PublicPlanPage');
const items = catalog as CatalogItem[];

function page(id: string, anchor: string | null = null) {
  const item = items.find((x) => x.id === id)!;
  return renderToStaticMarkup(React.createElement(PublicPlanPage, { text: item.text, info: exampleInfo(item, 142), config: null, today: '2026-11-24',
    initialAnchor: anchor, onPut: async () => 'handoff' as const }));
}
const taps = (html: string) => (html.match(/<(button|a) /g) ?? []).length;

test('first screen: 7 · 5 · 7 · 5 things to press (v4.2 table: 입학 · 걷기 · 차 정비 · 이사)', () => {
  assert.deepEqual(['C-01', 'v6-walk3', 'C-21', 'v6-move'].map((id) => taps(page(id))), [7, 5, 7, 5]);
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
