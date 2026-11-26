import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RecordView } from '../../../../../lib/flow/task-unit/compute/record-kind';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { RecordRing, RecordChip, SuggestChip, RecordSheet, GoalEditor } = req('./RecordParts') as typeof import('./RecordParts');
const html = (type: React.ElementType, props: object) => renderToStaticMarkup(React.createElement(type, props));
const noop = () => {};
const water: RecordView = { mode: 'goal', goal: { target: 8, unit: '잔' }, amount: 3, period: 'day', done: false };
const run: RecordView = { mode: 'goal', goal: { target: 3, unit: '회' }, amount: 1, period: 'week', done: false, durationMin: 30 };
const book: RecordView = { mode: 'goal', goal: { target: 300, unit: '쪽' }, amount: 120, period: 'task', done: false };

test('기록 종류 parts: ring and chip show the five looks; +1 only while a count goal runs', () => {
  const shapes = [[{ ...water, amount: 0 }, 'none'], [water, 'prog'], [{ ...book, done: true }, 'partdone'], [{ ...water, amount: 8, done: true }, 'reach'],
    [{ ...water, amount: 10, done: true }, 'over']] as const;
  for (const [view, shape] of shapes) {
    assert.match(html(RecordRing, { view, title: '물', onTap: noop }), new RegExp('data-record-ring="' + shape + '"'));
    assert.match(html(RecordChip, { view, title: '물', onPlus: noop, onSheet: noop }), new RegExp('data-record-chip="' + shape + '"'));
  }
  assert.match(html(RecordRing, { view: water, title: '물', onTap: noop }), /aria-label="오늘 3\/8잔 기록"/);
  assert.match(html(RecordRing, { view: water, title: '물', onTap: noop }), /aria-haspopup="dialog"/);
  assert.match(html(RecordRing, { view: { ...water, amount: 8, done: true }, title: '물', onTap: noop }), /aria-label="오늘 8\/8잔 기록"/);
  assert.match(html(RecordRing, { view: { mode: 'pct', goal: null, amount: 35, period: 'task', done: false }, title: '보고서', onTap: noop }), /aria-label="진행률 35% 기록"/);
  const chip = html(RecordChip, { view: water, title: '물', onPlus: noop, onSheet: noop });
  assert.match(chip, /<span>3\/8잔<\/span><span[^>]*>\+1<\/span>/);
  assert.match(chip, /aria-label="물 오늘 3\/8잔, 1잔 더하기\(길게 누르면 기록 창\)"/);
  assert.doesNotMatch(html(RecordChip, { view: { ...water, amount: 8, done: true }, title: '물', onPlus: noop, onSheet: noop }), /\+1/);
  assert.match(html(RecordChip, { view: { ...book, done: true }, title: '책', onPlus: noop, onSheet: noop }), /120\/300쪽 · 여기까지/);
  assert.match(html(RecordChip, { view: { ...run, timerStartedAt: Date.now() }, title: '달리기', onPlus: noop, onSheet: noop }), /▶ 0:0\d/);
  assert.match(html(SuggestChip, { goal: { target: 8, unit: '잔' }, onAdopt: noop }), /목표로 · <b>8잔<\/b>/);
});

test('the record sheet: quick values by unit, the helper timer of a count task, 여기까지 below the goal only', () => {
  const sheet = html(RecordSheet, { view: run, title: '달리기', onSave: noop, onTimer: noop, onClose: noop });
  assert.match(sheet, /aria-label="달리기 기록"/);
  assert.match(sheet, /이번 주 목표 3회/);
  assert.match(sheet, />\+1회<.*>\+2회<.*>\+3회</);
  assert.match(sheet, /▶ 30분 타이머 \(걸리는 시간\)/);
  assert.match(sheet, /data-record-part=""/);
  const study = html(RecordSheet, { view: { mode: 'goal', goal: { target: 2, unit: '시간' }, amount: 0.5, period: 'day', done: false }, title: '공부', onSave: noop, onTimer: noop, onClose: noop });
  assert.match(study, />\+30분<.*>\+1시간<.*>\+2시간</);
  assert.match(study, /▶ 시작 \(앱을 닫아도 셈\)/);
  const reached = html(RecordSheet, { view: { ...water, amount: 8, done: true }, title: '물', onSave: noop, onClose: noop });
  assert.doesNotMatch(reached, /여기까지 끝내기/);
  assert.match(html(RecordSheet, { view: { mode: 'pct', goal: null, amount: 40, period: 'task', done: false }, title: '보고서', onSave: noop, onClose: noop }),
    /100%가 되면 끝냄으로 할지 먼저 물어요/);
});

test('the goal editor: 체크 | 진행률 | 목표, a unit typed in with the usual chips, the note, 기록 바꾸기', () => {
  const goal = html(GoalEditor, { mode: 'goal', goal: { target: 8, unit: '잔' }, period: 'day', repeatLabel: '매일', onChange: noop, onRecord: noop });
  assert.match(goal, /aria-label="기록 방식"/);
  assert.match(goal, /aria-pressed="true"[^>]*>목표</);
  assert.match(goal, /maxLength="10"/);
  for (const u of ['잔', '번', '회', '분', '시간', '쪽', 'km', '문제', '회독']) assert.ok(goal.includes('>' + u + '</button>'), u);
  assert.match(goal, /매일 반복이라 날마다 0부터 세요/);
  assert.match(goal, /data-record-open=""[^>]*>기록 바꾸기/);
  const check = html(GoalEditor, { mode: 'check', goal: null, period: 'task', onChange: noop, onRecord: noop });
  assert.doesNotMatch(check, /기록 바꾸기|단위/);
});
