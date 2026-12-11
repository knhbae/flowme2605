// Codex sim-loopa 12/11 P0 1: an undated folder shared as a plan came back as 3·4·5·1·6·2. The send order compared the
// folder's sort keys with localeCompare, while the folder sorts them by code point (compareOrder): real keys use the whole
// printable ASCII range ('O', 'g', '|', '~`', …), where locale order and code point order differ.
import assert from 'node:assert/strict';
import test from 'node:test';
import { compareOrder, keyBetween } from '../model/sort-key';
import { folderToFlowV14, type FlowSendTask } from './folder-to-flow';
import { readPlanText } from './read/plan';
import { planToFlowDraftV14 } from './read/to-draft';
import { takeV14 } from './take-v14';

const FOLDER = 'folder-loopa';

/** Rows as written one after another at the end of a folder (keyBetween(last, null)), so the folder order is 1..n. */
function pasted(titles: readonly string[]): FlowSendTask[] {
  let key: string | null = null;
  return titles.map((title, i) => {
    key = keyBetween(key, null, 'Ab')!;
    return {
      id: `t-${String(i + 1).padStart(2, '0')}`, folder_id: FOLDER, parent_id: null, title, memo: null, sort_key: key,
      do_unit: 'none', do_date: null, do_time: null, due_date: null, deleted_at: null, own_values: {}, repeat_from: null, status: 'open',
    };
  });
}

function checkOrder(titles: readonly string[]) {
  const tasks = pasted(titles);
  // The folder itself shows them in this order.
  assert.deepEqual([...tasks].sort(compareOrder).map(t => t.title), titles);
  const sent = folderToFlowV14({ folder: { id: FOLDER, title: '순서 확인' }, tasks });
  assert.equal(sent.shape, 'undated');
  // Share preview (the sheet's rows) and the link's draft.
  assert.deepEqual(sent.rows.map(r => r.title), titles, 'share preview rows keep the folder order');
  assert.deepEqual(sent.draft.steps.map(s => s.title), titles, 'draft steps keep the folder order');
  // The plan text the receive page reads.
  const back = planToFlowDraftV14(readPlanText(sent.planText), { title: sent.draft.title }).draft!;
  assert.deepEqual(back.steps.map(s => s.title), titles, 'plan text keeps the folder order');
  // The receiver's import.
  const taken = takeV14(sent.draft, { anchor: null, selected: sent.draft.steps.map(s => s.id), past: {} }, '2026-12-11');
  assert.deepEqual(taken.rows.filter(r => r.kind === 'task').map(r => r.title), titles, 'import keeps the folder order');
}

test('loopa P0 1: six undated week lines are shared in the folder order', () => {
  checkOrder(['1주차 걷기', '2주차 가볍게 뛰기', '3주차 3km', '4주차 5km', '5주차 7km', '6주차 10km']);
});

test('loopa P0 1: a 15-line paste is shared from its first line, in order', () => {
  checkOrder(Array.from({ length: 15 }, (_, i) => `${i + 1}번째 문장을 따라 해 보기`));
});
