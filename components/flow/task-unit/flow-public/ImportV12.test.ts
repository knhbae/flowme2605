import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FlowPublic, FlowStep, TakeChoice } from '../../../../lib/flow/task-unit/flow/types';

Object.assign(globalThis, { React });
const req = createRequire(__filename); req.extensions['.css'] = module => { module.exports = {}; };
const { ImportV12 } = req('./ImportV12') as typeof import('./ImportV12');

const today = '2026-11-17';
const step = (n: number, title: string, offset: number): FlowStep => ({ id: 'step-' + n, title, description: '', completion: '', sourceUrl: '', caution: '',
  when: { unit: 'day', offset }, time: null, dueOffset: null, subchecks: [], repeat: null });
// A nine-week plan taken five weeks before the day: four steps are already past.
const flow: FlowPublic = { flowId: 'flow-00000000-0000-4000-8000-000000000011', versionId: 'fver-00000000-0000-4000-8000-000000000022', number: 1,
  publishedAt: '2026-11-01T00:00:00Z', title: '첫 돌잔치 준비', summary: '', authorLabel: '작성자', source: { kind: 'mine', label: '', url: '' }, anchor: 'last',
  steps: [step(1, '장소 알아보기', -63), step(2, '날짜 정하기', -56), step(3, '초대 명단', -49), step(4, '돌상 업체', -42), step(5, '답례품 주문', -14), step(6, '돌잔치 날', 0)] };
const html = (choice: TakeChoice, extra: object = {}) => renderToStaticMarkup(React.createElement(ImportV12, { flow, choice, today, onChange: () => {}, folderName: '첫 돌잔치 준비',
  setFolderName: () => {}, anchorName: '돌잔치 날', setAnchorName: () => {}, dayCounts: { '2026-12-05': 3 }, busy: false, ready: true, write: () => {}, ...extra }));
const choice = (anchor: string | null, past: TakeChoice['past'] = {}): TakeChoice => ({ anchor, selected: flow.steps.map(s => s.id), past });

test('flow-import-v1: asks by the anchor name, folder name folded, no "기준일" anywhere', () => {
  const page = html(choice('2026-12-19'));
  assert.ok(page.includes('돌잔치 날이 언제인가요?'));
  assert.ok(page.includes('넣을 폴더 · <b>첫 돌잔치 준비</b>') && page.includes('>바꾸기<'), 'folder name is one folded line');
  assert.ok(!/<input[^>]*value="첫 돌잔치 준비"/.test(page), 'no folder name field until 바꾸기');
  assert.ok(!page.includes('기준일'));
});

test('flow-import-v1: four past steps default to 오늘로, 하루씩 나누기 stands out, each step offers 다른 날', () => {
  const page = html(choice('2026-12-19'));
  assert.ok(page.includes('이미 지난 단계 4개'));
  assert.ok(page.includes('data-v12-spread="strong"'));
  assert.equal((page.match(/data-v12-past-step=/g) ?? []).length, 4);
  assert.equal((page.match(/aria-pressed="true">오늘로</g) ?? []).length, 4, 'default 오늘로');
  assert.equal((page.match(/>다른 날</g) ?? []).length, 4);
  assert.ok(!page.includes('날짜 고르기'));
  assert.ok(page.includes('9주 전') || page.includes('63일 전'));
});

test('flow-import-v1: the preview lists where each step lands, marks the day itself and counts my own tasks', () => {
  const page = html(choice('2026-12-19', { 'step-1': { action: 'done' }, 'step-2': { action: 'omit' }, 'step-3': { action: 'date', day: '2026-11-20' } }));
  assert.ok(page.includes('data-v12-plan'));
  assert.ok(page.includes('끝낸 일로 들어가 진행에 셉니다.') && page.includes('가져오지 않습니다.'));
  assert.ok(/data-end="true".*돌잔치 날/.test(page), 'the anchor day is marked with its name');
  assert.ok(page.includes('내 할 일 3개 있음'), '12/5 has three of my tasks (답례품 주문 lands there)');
  assert.ok(page.includes('5개를 ‘첫 돌잔치 준비’ 폴더에 넣습니다.'), 'one step left out');
});

test('flow-import-v1: three past steps do not push 하루씩 나누기; no date means no past card', () => {
  const late = html(choice('2027-01-02'));
  assert.ok(late.includes('이미 지난 단계 3개') && late.includes('data-v12-spread=""'));
  const undated = html(choice(null));
  assert.ok(!undated.includes('이미 지난 단계'));
  assert.ok(undated.includes('날짜 없음'));
});
