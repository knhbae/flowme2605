import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { newBatchId, newCmdId, newDeviceId, newOpId, newRepeatId, newTaskId } from './ids';
import type { TuOp } from './ops';
import type { TuStore } from './store-port';
import {
  isExtraValues, isOccurrenceOwnValues, isRepeatOwnValues, isValidOwnValues, nextExtra, readExtra, readOwnValues, unknownOwnKeys,
} from './task-extra';
import { AFTER_WRITE, followersOf, isAfterId, readAfter } from './task-after';
import { cleanItemMemo, isItemMemoMap, ITEM_MEMO_WRITE, itemMemoText, readItemMemos, resolveItemMemos } from './item-memo';
import type { TuLink } from './task-links';
import type { TuOccurrence, TuRepeat, TuTask } from './types';
import { isTuOp, isTuPullResult, isTuRows, type TuRequest } from './wire';
import { nextTaskAfter, taskAfterOp } from '../actions/after-commands';
import { checklistWithMemo, nextOccurrenceItemMemos, occurrenceItemMemoOp, repeatDraftWithItemMemo } from '../actions/item-memo-commands';
import { nextOccurrenceLinks } from '../actions/link-commands';
import { buildRepeatDurationResizeOp } from '../actions/time-grid-commands';
import { detachOps, draftFromLine, validateRepeatDraft } from '../repeat/commands';
import { buildTaskText } from '../export/text';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';

// r4 (12/1, 사용자 "ㅇㅇ 그렇게해주세요"): 이어진 일 (own_values.after, tasks) and 하위 항목 메모 (checklist[].memo '모든 회차',
// occurrence own_values.item_memos '이번만') ride 20261202100000 with 링크: read and kept now, written only behind switches.
const TODAY = '2026-12-02';
const CLOCK = Date.parse(TODAY + 'T10:00:00Z');
const OWNER = 'new-fields-20261202-synthetic';
const DRIVE: TuLink = { url: 'https://drive.google.com/drive/folders/abc' };
const PREV = 'task-0b7c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3';

// SQL allow_goal = true is a task (after allowed); false is a repeat or an occurrence override (item_memos allowed by the
// validator; tu_repeat_valid_stage3 refuses it on repeats).
const sqlScope = (allowGoal: boolean) => allowGoal ? { allowGoal, allowNull: true, allowAfter: true } : { allowGoal, allowItemMemos: true };
const SQL_ANSWERS: [unknown, boolean, boolean][] = [
  [{ after: PREV, place: '도서관' }, true, true],
  [{ after: 'task-1' }, false, false],
  [{ after: '' }, true, false],
  [{ after: '   ' }, true, false],
  [{ after: 7 }, true, false],
  [{ item_memos: { i1: '이번엔 3세트만', i2: '첫 줄\n둘째 줄' }, links: [] }, false, true],
  [{ item_memos: {} }, false, true],
  [{ item_memos: { i1: 'x' } }, true, false],
  [{ item_memos: { i1: '' } }, false, false],
  [{ item_memos: { ' ': 'x' } }, false, false],
  [{ item_memos: { i1: 3 } }, false, false],
  [{ item_memos: ['x'] }, false, false],
];

test('새 키 validator: the app answers what the SQL verify file pins (after: tasks only; item_memos: overrides only)', () => {
  for (const [value, allowGoal, expected] of SQL_ANSWERS) assert.equal(isValidOwnValues(value, sqlScope(allowGoal)), expected, JSON.stringify(value));
  const verify = fs.readFileSync(path.resolve(__dirname, '../../../../supabase/operator/20261202100000_flowme_tu_links_v1_verify.sql'), 'utf8');
  const pinned = [...verify.matchAll(/(not )?flowme_private\.tu_own_values_valid_v1\('(.+?)'::jsonb, (true|false)\)/g)]
    .map(m => [JSON.parse(m[2]), m[3] === 'true', !!m[1]] as [unknown, boolean, boolean])
    .filter(([v]) => typeof v === 'object' && v !== null && ('after' in v || 'item_memos' in v));
  assert.deepEqual(pinned, SQL_ANSWERS, 'the verify file holds the same cases');
  // Long values (built with repeat() in SQL).
  assert.ok(isAfterId('a'.repeat(160)) && !isAfterId('a'.repeat(161)));
  assert.ok(isItemMemoMap({ i1: '가'.repeat(2000) }) && !isItemMemoMap({ i1: '가'.repeat(2001) }));
  assert.ok(!isItemMemoMap(Object.fromEntries(Array.from({ length: 501 }, (_, i) => ['i' + i, 'x']))));
  // Scopes as the app checks them.
  assert.ok(isExtraValues({ after: PREV, links: [DRIVE], goal: { target: 1, unit: '회' } }));
  assert.ok(!isExtraValues({ item_memos: { i1: 'x' } }), 'a task has no item memos');
  assert.ok(!isRepeatOwnValues({ after: PREV }) && !isRepeatOwnValues({ item_memos: { i1: 'x' } }), 'a repeat holds neither');
  assert.ok(isOccurrenceOwnValues({ item_memos: { i1: 'x' }, duration: '1시간' }) && !isOccurrenceOwnValues({ after: PREV }));
  assert.deepEqual(unknownOwnKeys({ after: PREV, item_memos: {}, links: [], place: 'x', goal: 1, future: 1 }), ['future']);
});

test('새 키 are read and kept: place edit keeps after, override edits keep item memos, a task → repeat leaves after behind', () => {
  assert.equal(readAfter({ after: PREV }), PREV);
  assert.equal(readAfter({ after: '  ' }), null);
  assert.deepEqual(readExtra({ after: PREV, place: '도서관' }), { place: '도서관', after: PREV });
  assert.deepEqual(nextExtra({ after: PREV, goal: { target: 8, unit: '잔' } }, 'place', '강의실'), { place: '강의실', after: PREV, goal: { target: 8, unit: '잔' } });
  assert.deepEqual(readOwnValues({ item_memos: { i1: 'a', bad: 3 } }), {}, 'an invalid map is not carried');
  assert.deepEqual(readOwnValues({ item_memos: { i1: 'a' }, links: [] }), { links: [], item_memos: { i1: 'a' } });
  assert.deepEqual(nextOccurrenceLinks({ item_memos: { i1: 'a' } }, [DRIVE]), { links: [DRIVE], item_memos: { i1: 'a' } });
  const repeat = { id: newRepeatId(), title: '운동', folder_id: null, memo: null, time: '07:00', rule: { freq: 'daily' }, start_date: TODAY,
    ends: { kind: 'none' }, notify_off: false, own_values: {}, goal: null, checklist: [{ id: 'i1', title: '스쿼트', memo: '무릎 조심' }, { id: 'i2', title: '런지' }],
    seq: 3, created_at: '', updated_at: '', deleted_at: null, ext: {}, delete_batch: null, origin: null, groups: {}, stopped_on: null, prev_repeat_id: null,
  } as unknown as TuRepeat;
  const occurrence = { repeat_id: repeat.id, day: TODAY, status: 'open', percent: 0, time: null, done_on: null, title_snapshot: '운동',
    done_item_ids: [], detached_task_id: null, memo: null, ext: { own_values: { item_memos: { i1: '오늘은 3세트', i2: '쉬기' } } }, at_ms: 0, device_id: 'd',
    seq: 4, created_at: '', updated_at: '', deleted_at: null } as unknown as TuOccurrence;
  const resized = buildRepeatDurationResizeOp(repeat, TODAY, occurrence, 30);
  assert.ok(resized.ok && resized.ops[0].kind === 'occ.put');
  if (resized.ok && resized.ops[0].kind === 'occ.put') assert.deepEqual(resized.ops[0].value.own_values, { item_memos: { i1: '오늘은 3세트', i2: '쉬기' }, duration: '30분' });
  // Both memos show for the day; neither replaces the other.
  assert.deepEqual(resolveItemMemos(repeat, occurrence), { i1: { all: '무릎 조심', once: '오늘은 3세트' }, i2: { once: '쉬기' } });
  assert.deepEqual(resolveItemMemos(repeat, null), { i1: { all: '무릎 조심' } });
  assert.equal(itemMemoText({ all: '무릎 조심', once: '오늘은 3세트' }), '무릎 조심\n오늘은 3세트');
  // A task → repeat conversion carries texts and links, not after.
  const tid = newTaskId();
  const task = { id: tid, parent_id: null, deleted_at: null, memo: null, notify_off: false, own_values: { after: PREV, place: '헬스장', links: [DRIVE] } } as unknown as TuTask;
  const store = { getTask: (id: string) => id === tid ? task : undefined, getTasks: () => [task] } as unknown as TuStore;
  const draft = draftFromLine(store, tid, '운동', { folder_id: null, do_unit: 'day', do_date: TODAY, do_time: null } as never, TODAY, true);
  assert.deepEqual(draft.own_values, { place: '헬스장', links: [DRIVE] });
  // A moved-out round: each sub-task gets both memos as its memo.
  const detachStore = { getTasks: () => [], deviceId: 'device-0001', getRecordNotes: () => [], getRepeats: () => [], getOccurrences: () => [occurrence] } as unknown as TuStore;
  const ops = detachOps(detachStore, repeat, TODAY, { do_unit: 'day', do_date: TODAY, do_time: null }, occurrence, true, false);
  const children = ops.filter(o => o.kind === 'task.put' && o.row.parent_id) as Extract<TuOp, { kind: 'task.put' }>[];
  assert.deepEqual(children.map(o => [o.row.title, o.row.memo ?? null]), [['스쿼트', '무릎 조심\n오늘은 3세트'], ['런지', '쉬기']]);
  assert.ok(ops.every(op => isTuOp(op)));
});

test('새 키 switches on (F4, 묶음 5 2단계); off: builders write nothing; on: they build the whole value', () => {
  assert.equal(AFTER_WRITE, true);
  assert.equal(ITEM_MEMO_WRITE, true);
  const task = { id: newTaskId(), seq: 2, deleted_at: null, own_values: { place: '도서관' } } as unknown as TuTask;
  assert.equal(taskAfterOp(task, PREV, false), null);
  const on = taskAfterOp(task, PREV, true, CLOCK);
  assert.ok(on && isTuOp(on));
  assert.deepEqual(on && on.kind === 'task.set' ? on.value : null, { own_values: { place: '도서관', after: PREV } });
  assert.equal(taskAfterOp(task, task.id, true), null, 'not itself');
  assert.equal(taskAfterOp({ ...task, own_values: { after: PREV } } as TuTask, PREV, true), null, 'same: no command');
  assert.deepEqual(nextTaskAfter({ after: PREV, place: 'x' }, null), { place: 'x' });
  assert.equal(nextTaskAfter({ after: PREV }, null), null);
  const repeat = { id: newRepeatId(), checklist: [{ id: 'i1', title: '스쿼트' }] } as unknown as TuRepeat;
  assert.equal(occurrenceItemMemoOp(repeat, TODAY, undefined, 'i1', '3세트', false), null);
  const draft = { title: '운동', rule: { freq: 'daily' as const }, start_date: TODAY, ends: { kind: 'none' as const }, checklist: [{ id: 'i1', title: '스쿼트' }] };
  assert.equal(repeatDraftWithItemMemo(draft, 'i1', '무릎', false), draft);
  assert.deepEqual(repeatDraftWithItemMemo(draft, 'i1', '  무릎\r\n조심  ', true).checklist, [{ id: 'i1', title: '스쿼트', memo: '무릎\n조심' }]);
  assert.equal(repeatDraftWithItemMemo(draft, 'nope', '무릎', true), draft);
  assert.deepEqual(checklistWithMemo([{ id: 'i1', title: 'a', memo: 'm' }], 'i1', ''), [{ id: 'i1', title: 'a' }]);
  const occOp = occurrenceItemMemoOp(repeat, TODAY, undefined, 'i1', '3세트', true);
  assert.ok(occOp && isTuOp(occOp) && occOp.kind === 'occ.put');
  assert.deepEqual(occOp && occOp.kind === 'occ.put' ? occOp.value : null, { own_values: { item_memos: { i1: '3세트' } } });
  assert.equal(occurrenceItemMemoOp(repeat, TODAY, undefined, 'zz', '3세트', true), null, 'no such item');
  assert.deepEqual(nextOccurrenceItemMemos({ item_memos: { i1: 'a' }, links: [] }, 'i1', null), { links: [] });
  assert.equal(nextOccurrenceItemMemos({ item_memos: { i1: 'a' } }, 'i1', ''), null);
  assert.equal(cleanItemMemo('   '), undefined);
  assert.throws(() => validateRepeatDraft({ ...draft, checklist: [{ id: 'i1', title: 'a', memo: '' }] }), /메모/);
  assert.deepEqual(followersOf([{ id: 'b', own_values: { after: 'a' }, deleted_at: null }, { id: 'c', own_values: { after: 'a' }, deleted_at: 'x' }], 'a').map(t => t.id), ['b']);
});

test('새 키 wire: rows with the new keys pass the receive check; misplaced keys are refused', () => {
  const repeatRow = { id: newRepeatId(), seq: 1, created_at: TODAY + 'T00:00:00Z', updated_at: TODAY + 'T00:00:00Z', deleted_at: null,
    groups: {}, ext: {}, origin: null, delete_batch: null, title: '운동', start_date: TODAY, rule: { freq: 'daily' }, ends: { kind: 'none' },
    memo: null, folder_id: null, time: null, checklist: [{ id: 'i1', title: '스쿼트', memo: '무릎\n조심' }], notify_off: false, prev_repeat_id: null, stopped_on: null };
  const rows = { tasks: [], folders: [], dayRecords: [], repeats: [repeatRow] };
  assert.ok(isTuRows(rows));
  assert.ok(!isTuRows({ ...rows, repeats: [{ ...repeatRow, checklist: [{ id: 'i1', title: '스쿼트', memo: '' }] }] }));
  assert.ok(!isTuRows({ ...rows, repeats: [{ ...repeatRow, own_values: { item_memos: { i1: 'x' } } }] }));
  const head = { opId: newOpId(), at: CLOCK };
  assert.ok(isTuOp({ ...head, kind: 'task.set', group: 'extra', id: newTaskId(), base: 1, value: { own_values: { after: PREV } } }));
  assert.ok(!isTuOp({ ...head, kind: 'task.set', group: 'extra', id: newTaskId(), base: 1, value: { own_values: { item_memos: { i1: 'x' } } } }));
  assert.ok(isTuOp({ ...head, kind: 'occ.put', id: newRepeatId(), base: 0, day: TODAY, value: { own_values: { item_memos: { i1: 'x' } } } }));
  assert.ok(!isTuOp({ ...head, kind: 'occ.put', id: newRepeatId(), base: 0, day: TODAY, value: { own_values: { after: PREV } } }));
});

test('새 키 export: TXT shows each item memo, the day\'s own with its date', () => {
  const rep = { id: 'r-1', title: '운동', folder_id: null, memo: null, time: null, rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' },
    notify_off: false, own_values: {}, goal: null, checklist: [{ id: 'i1', title: '스쿼트', memo: '무릎\n조심' }], stopped_on: null, prev_repeat_id: null,
    seq: 1, created_at: TODAY + 'T00:00:00Z', updated_at: TODAY + 'T00:00:00Z', deleted_at: null, ext: {}, delete_batch: null, origin: null, groups: {} };
  const occ = { repeat_id: 'r-1', day: '2026-12-05', status: 'open', percent: 0, time: null, done_on: null, title_snapshot: '운동', done_item_ids: [],
    detached_task_id: null, memo: null, ext: { own_values: { item_memos: { i1: '3세트만' } } }, at_ms: 0, device_id: 'd', seq: 2,
    created_at: TODAY + 'T00:00:00Z', updated_at: TODAY + 'T00:00:00Z', deleted_at: null };
  const text = buildTaskText({ rows: { tasks: [], folders: [], dayRecords: [], repeats: [rep], occurrences: [occ] }, today: TODAY, scope: { kind: 'all' } } as never).text;
  assert.match(text, / {2}- \[ \] 스쿼트\n {4}- 메모: 무릎 \/ 조심\n {4}- 2026-12-05 메모: 3세트만/);
});

test('새 키 round trip with the switches on: store → server → pull; a place edit keeps after, a link edit keeps item memos', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const storage = new Map<string, string>();
  const requests: TuRequest[] = [];
  const store = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => { requests.push(req); return backend.handle(OWNER, req); },
    wait: async () => {},
  });
  try {
    const first = newTaskId(), second = newTaskId();
    await store.putTask(first, { title: '자료 찾기', do_unit: 'day', do_date: TODAY, do_time: null, sort_key: 'J', folder_id: null, parent_id: null });
    await store.putTask(second, { title: '초안 쓰기', do_unit: 'day', do_date: TODAY, do_time: null, sort_key: 'K', folder_id: null, parent_id: null });
    await store.flush();
    assert.equal(taskAfterOp(store.getTask(second), first, false), null);
    assert.doesNotMatch(JSON.stringify(requests), /"after"|item_memos/, 'switches off: nothing new left the device');
    await store.commitOps([taskAfterOp(store.getTask(second), first, true, CLOCK)!]);
    const row = store.getTask(second)!;
    await store.commitOps([{ kind: 'task.set', group: 'extra', id: second, base: row.seq, opId: newOpId(), at: CLOCK,
      value: { own_values: nextExtra(row.own_values, 'place', '도서관') } } as TuOp]);
    await store.flush();
    assert.deepEqual(followersOf(store.getTasks(), first).map(t => t.id), [second], '→ 이어짐 is found, not stored');
    // A repeat with an item memo and a day's own memo, from another device; then a link edit here keeps the day's memo.
    const rep = newRepeatId();
    const r = backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(),
      commands: [{ cmdId: newCmdId(), ops: [
        { kind: 'repeat.put', id: rep, opId: newOpId(), at: CLOCK, row: { title: '운동', rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' },
          checklist: [{ id: 'i1', title: '스쿼트', memo: '무릎 조심' }] } },
        { kind: 'occ.put', id: rep, opId: newOpId(), at: CLOCK, base: 0, day: TODAY, value: { own_values: { item_memos: { i1: '3세트만' } } } },
      ] }] } });
    assert.ok(r.ok && !!r.value && 'results' in r.value && r.value.results.every((x: { result: string }) => x.result === 'applied'), JSON.stringify(r));
    await store.flush();
    const occ = store.getOccurrences().find(o => o.repeat_id === rep && o.day === TODAY);
    assert.deepEqual(readItemMemos(occ?.ext?.own_values), { i1: '3세트만' });
    await store.commitOps([{ ...(await import('../actions/link-commands')).occurrenceLinksOp(store.getRepeats().find(x => x.id === rep)!, TODAY, occ, [DRIVE], true)! }]);
    await store.flush();
    const pulled = backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 500 });
    assert.ok(isTuPullResult(pulled) && pulled.ok);
    if (!pulled.ok) return;
    assert.deepEqual(pulled.value.rows.tasks.find(t => t.id === second)?.own_values, { after: first, place: '도서관' });
    assert.deepEqual(pulled.value.rows.repeats?.find(x => x.id === rep)?.checklist, [{ id: 'i1', title: '스쿼트', memo: '무릎 조심' }]);
    assert.deepEqual(pulled.value.rows.occurrences?.find(o => o.repeat_id === rep)?.ext.own_values, { links: [DRIVE], item_memos: { i1: '3세트만' } });
  } finally {
    store.close();
  }
});
