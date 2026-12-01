/**
 * PutChoiceRows outside the authoring screen (the public Flow page's 넣기 확인, 공개 v4.2 `data-put-choices`): it renders from
 * putPreview alone, with no store, and `rows` leaves out what a host does not ask about.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import catalog from '../../../../lib/flow/task-unit/authoring/catalog-v62.json';
import { NO_CHOICES, applyPutChoices, putPreview, type PutChoices } from '../../../../lib/flow/task-unit/authoring/put-choices';

const req = createRequire(__filename); req.extensions['.css'] = (m) => { m.exports = {}; };
(globalThis as { React?: typeof React }).React = React;
const { PutChoiceRows } = req('./PutChoiceRows') as typeof import('./PutChoiceRows');
const TODAY = '2026-11-24';
const text = (id: string) => (catalog as unknown as { id: string; text: string }[]).find((x) => x.id === id)!.text;

function rows(id: string, anchorDate: string | null, choices: PutChoices = NO_CHOICES, show?: { week?: boolean; span?: boolean; past?: boolean }) {
  const plan = { text: text(id), anchorDate, on: [] as string[], picks: {} };
  const pv = putPreview(plan, choices, TODAY);
  return { pv, html: renderToStaticMarkup(React.createElement(PutChoiceRows, { today: TODAY, choices, onChoices: () => {}, pv, rows: show })) };
}

test('걷기: the 반복 row, both ways, and the 할 일마다 fold; 요일 정하기 draws the weekday row', () => {
  const any = rows('v6-walk3', '2026-11-30');
  assert.match(any.html, /data-plan-put-week="any"/);
  assert.match(any.html, /주 3회 할 일 3개/);
  assert.match(any.html, /6주 동안 주마다 한 건씩 들어가서 달력에 6번이에요/);
  assert.match(any.html, /할 일마다 고르기/);
  assert.doesNotMatch(any.html, /data-plan-past=/);
  const line = any.pv.base.phases[0].tasks[0].lineIndex;
  const days = rows('v6-walk3', '2026-11-30', { ...NO_CHOICES, week: { [line]: { mode: 'days', days: [2, 3, 5] } } });
  assert.match(days.html, /data-plan-put-week="mixed"/);
  assert.match(days.html, /aria-pressed="true">화</);
});

test('입학 준비: the ‘3개월 전’ row; a calendar file asks no past row; one\'s own plan only the past row', () => {
  const school = rows('C-01', '2027-03-02');
  assert.match(school.html, /‘3개월 전’ 단계 기간/);
  assert.match(school.html, /12\/2부터 1주/);
  const late = rows('C-01', '2026-12-10', NO_CHOICES, { past: false });
  assert.doesNotMatch(late.html, /이미 지난 할 일/);
  const own = rows('C-01', '2026-12-10', NO_CHOICES, { week: false, span: false });
  assert.match(own.html, /이미 지난 할 일 \d+개/);
  assert.doesNotMatch(own.html, /단계 기간/);
  // Nothing to ask: nothing drawn.
  assert.equal(rows('C-21', null).html, '');
});

test('the request the public page puts is the plan with the choices written in', () => {
  const plan = { text: text('C-01'), anchorDate: '2027-03-02', on: [] as string[], picks: {} };
  const school = rows('C-01', '2027-03-02');
  const line = school.pv.base.phases[0].lineIndex;
  const choices = { ...NO_CHOICES, span: { [line]: 1 } };
  const pv = putPreview(plan, choices, TODAY);
  // 12/1 flow-dates (Codex r3): 그날부터 1주 is no longer the whole month; it starts the plan date's own day 3 months before.
  assert.equal(pv.request.draft.steps[0].when.unit, 'monthday');
  assert.deepEqual(pv.request.draft.steps[0].when, { unit: 'monthday', offset: -3 });
  assert.equal(applyPutChoices(plan, choices, TODAY).text.split('\n')[line], '3개월 전부터 1주 · 취학통지서·예비소집 챙기기');
});

test('Codex 24e P3: saving 아무 때나 takes every alarm line off the task, however many', () => {
  const { clearField } = req('./Sheets') as typeof import('./Sheets');
  const lines = ['걷기', '기준 날: 시작하는 날', '', '  주 3회 걷기', ...Array.from({ length: 25 }, (_, i) => '    알림: ' + (i + 1) + '분 전'), '    장소: 공원', '  스트레칭'];
  const out = clearField(lines.join('\n'), 3, 'alarm');
  assert.deepEqual(out.split('\n'), ['걷기', '기준 날: 시작하는 날', '', '  주 3회 걷기', '    장소: 공원', '  스트레칭']);
  assert.equal(clearField(out, 3, 'alarm'), out);
});
