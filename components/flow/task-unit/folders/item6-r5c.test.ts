// 날짜 미정 일정 보관 r5c (Codex item6 r5b browser check, 12/8): one reproduction per fixed finding (P1 1, P1 2, P2 3, P2 4).
// P1 3 (열어 둔 폴더에 할 일 추가) is the base commit's bug, fixed on the folder branch (35eb357b), not here. Synthetic rows only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { deletedWithFolder } from '../../../../lib/flow/task-unit/compute/trash';
import { putV14Ops } from '../../../../lib/flow/task-unit/flow/put-v14';
import type { FlowDraftV14, FlowPublic, FlowStepV14, TakeChoiceV14 } from '../../../../lib/flow/task-unit/flow/types';
import { newBatchId, newCmdId, newDeviceId, newFolderId, newOpId, newRepeatId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuRows } from '../../../../lib/flow/task-unit/model/types';
import { historyDays } from '../../../../lib/flow/task-unit/compute/repeat-history';
import { buildOccurrenceCheckOp, buildOccurrenceEditOp } from '../../../../lib/flow/task-unit/repeat/edit-model';
import { projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import { repeatStopDay } from '../../../../lib/flow/task-unit/repeat/stop-day';
import type { TuTransport } from '../../../../lib/flow/task-unit/store/sender';
import { sheetSearch } from '../daily/memo-search';
import { createImport } from '../../../../lib/flow/task-unit/server/flow-import';
import { blankRows, type Plan } from '../../../../lib/flow/task-unit/server/flow-state';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { importedRepeatSections, planMilestoneMove, planSectionRemove, seriesMovedRepeats, withMovedRepeats } from '../v14-view';

const req = createRequire(__filename);
const cssNames: Record<string, unknown> = new Proxy({}, { get: (_t, key) => (key === 'default' ? cssNames : key === '__esModule' || typeof key !== 'string' ? undefined : key) });
req.extensions['.css'] = m => { m.exports = cssNames; };
Object.assign(globalThis, { React });
const { DeleteChoice, folderDeleteCount } = req('./FoldersView') as typeof import('./FoldersView');
const { SectionRemoveSheet, ChangeViewSheet } = req('./FolderV2Detail') as typeof import('./FolderV2Detail');

const TODAY = '2026-12-06', CLOCK = Date.parse('2026-12-06T01:00:00Z'), STAMP = new Date(CLOCK).toISOString();
const noop = () => {};
const step = (id: string, title: string, extra: Partial<FlowStepV14> = {}): FlowStepV14 => ({ id, title, description: '', completion: '', sourceUrl: '', caution: '',
  when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null, ...extra });
/** 시안 v6 A (as item6-r5.test): 시험 날 with 단어 외우기 ×7 from −7, 모의고사 매주 토 −14 ~ −1, 수험표 챙기기 −1. */
const draft: FlowDraftV14 = {
  title: '시험 준비', summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first',
  anchors: [{ key: 'm1', label: '시험 날' }],
  steps: [
    step('step-1', '단어 외우기', { when: { unit: 'day', offset: -7 }, anchorKey: 'm1', time: '07:30', repeat: { rule: { freq: 'daily' }, untilOffset: null, count: 7 } }),
    step('step-2', '모의고사', { when: { unit: 'day', offset: -14 }, anchorKey: 'm1', repeat: { rule: { freq: 'weekly', weekdays: [6] }, untilOffset: -1, count: null } }),
    step('step-3', '수험표 챙기기', { when: { unit: 'day', offset: -1 }, anchorKey: 'm1', subchecks: [{ id: 'check-1', title: '사진' }] }),
  ],
};
const waiting: TakeChoiceV14 = { anchor: null, anchors: { m1: null }, selected: draft.steps.map(s => s.id), past: {} };

function server() {
  const db = new TuMemoryBackend(['owner-6'], () => CLOCK);
  const rows = () => { const r = db.handle('owner-6', { kind: 'pull', cursor: 0, max: 2000 }); assert.ok(r.ok); return (r.value as { rows: TuRows }).rows; };
  const plan = (): Plan => { const s = db.flowSnapshot('owner-6'); return { rows: blankRows(), removedDrafts: [], from: s.cursor, to: s.cursor, epoch: s.epoch, outcome: {}, publication: null }; };
  return { db, rows, plan };
}
async function device(db: TuMemoryBackend, transport: TuTransport = async r => db.handle('owner-6', r)) {
  const storage = new Map<string, string>();
  return createTuStore({
    owner: 'owner-6', database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport, wait: async () => {},
  });
}
type Store = Awaited<ReturnType<typeof device>>;
const head = (id: string) => ({ id, opId: newOpId(), at: CLOCK });
const move = (store: Store, id: string, date: string): TuOp => {
  const t = store.getTask(id)!;
  return { kind: 'task.move', id, opId: newOpId(), at: CLOCK, base: t.seq, today: TODAY, sort_key: t.sort_key, to: { do_unit: 'day', do_date: date, do_time: null } } as TuOp;
};
const liveSeries = (store: Store) => (store.getAnchorSeries?.() ?? []).filter(s => !s.deleted_at);

test('r5c 1 (P1): 폴더 지우기 → 할 일도 같이 지우기 takes the folder\'s repeats in its batch (a record stops one); the sheet counts them; 복구 and 되돌리기 bring them back', async () => {
  const { db, rows } = server();
  const a = await device(db);
  try {
    const folder = newFolderId(), task = newTaskId(), walk = newRepeatId(), stretch = newRepeatId();
    await a.commitOps([{ ...head(folder), kind: 'folder.put', row: { title: '운동', sort_key: 'a' } } as TuOp]);
    await a.commitOps([{ ...head(task), kind: 'task.put', row: { title: '운동화 사기', do_unit: 'none', sort_key: 'a', folder_id: folder } } as TuOp]);
    for (const [id, title] of [[walk, '걷기'], [stretch, '스트레칭']])
      await a.commitOps([{ ...head(id), kind: 'repeat.put', row: { title, folder_id: folder, rule: { freq: 'daily' }, start_date: '2026-12-01', ends: { kind: 'none' } } } as TuOp]);
    await a.commitOps([buildOccurrenceCheckOp({ id: walk }, '2026-12-04', true, TODAY)]);
    await a.flush();
    // the confirm sheet: what goes, and that the one with a record only stops
    const count = folderDeleteCount(a, folder, 1, TODAY);
    assert.deepEqual(count, { tasks: 1, repeats: 2, stopping: 1 });
    const sheet = renderToStaticMarkup(React.createElement(DeleteChoice, { remove: noop, cancel: noop, count }));
    assert.match(sheet, /할 일 1개 · 반복 2개/);
    assert.match(sheet, /기록이 있는 반복 1개는 멈추기만 해요/);
    assert.match(sheet, /role="dialog"[^>]*aria-modal="true"/, 'a modal sheet (P2 4 hides the notice under it)');

    await a.deleteFolder(folder, true);
    await a.flush();
    const f = () => rows().folders.find(x => x.id === folder)!, r = (id: string) => rows().repeats!.find(x => x.id === id)!;
    assert.ok(f().deleted_at && rows().tasks.find(x => x.id === task)!.deleted_at, 'the folder and its task go');
    assert.equal(r(stretch).deleted_at, STAMP);
    assert.equal(r(stretch).delete_batch, f().delete_batch, 'the repeat with no record is trashed in the folder\'s batch');
    assert.deepEqual([r(walk).deleted_at, r(walk).stopped_on], [null, TODAY], 'the one with a record stops; the record stays');
    assert.equal(a.getRepeats().filter(x => x.folder_id === folder && !x.deleted_at && !x.stopped_on).length, 0, 'no repeat of the deleted folder runs on 오늘 (폴더 없음)');
    assert.equal(deletedWithFolder(a.getRepeats().find(x => x.id === stretch)!, a.getFolders()), true, '휴지통 lists it under the folder, not on its own');

    await a.restoreFolder(folder);
    await a.flush();
    assert.ok(!f().deleted_at && !rows().tasks.find(x => x.id === task)!.deleted_at);
    assert.deepEqual([r(stretch).deleted_at, r(stretch).folder_id], [null, folder], '다시 살리기 brings it back into its folder');
    assert.equal(r(walk).stopped_on, TODAY, 'the stopped one stays stopped');

    // 되돌리기 right after the delete (the folder notice's undo, by folder and batch)
    await a.deleteFolder(folder, true);
    const batch = a.getFolders().find(x => x.id === folder)!.delete_batch!;
    assert.equal(a.getRepeats().find(x => x.id === stretch)!.delete_batch, batch);
    await a.undo({ folderId: folder, deleteBatch: batch });
    await a.flush();
    assert.ok(!f().deleted_at);
    assert.deepEqual([r(stretch).deleted_at, r(stretch).folder_id], [null, folder], '되돌리기 brings it back too');
    assert.equal(a.getHeld().length, 0);
  } finally { a.close(); }
});

test('r5c 2 (P1): an ordinary repeat of a public Flow\'s 묶음 is found by its import, so 묶음 빼기 takes it; a rule\'s repeat stays in no 묶음; the sheet counts stops apart', async () => {
  const { db, plan } = server();
  const d: FlowDraftV14 = {
    ...draft, sections: [{ key: 's1', label: '아침', anchorKey: null }],
    steps: [
      { ...draft.steps[0], sectionKey: 's1' },
      draft.steps[1], draft.steps[2],
      step('step-4', '화분 물 주기', { when: { unit: 'fixed', offset: 0, date: '12-08' }, sectionKey: 's1', repeat: { rule: { freq: 'daily' }, untilOffset: null, count: 5 } }),
      step('step-5', '스트레칭', { when: { unit: 'fixed', offset: 0, date: '12-08' }, sectionKey: 's1', repeat: { rule: { freq: 'daily' }, untilOffset: null, count: 5 } }),
      step('step-6', '물뿌리개 사기', { when: { unit: 'fixed', offset: 0, date: '12-10' }, sectionKey: 's1' }),
    ],
  };
  const flow = { ...d, flowId: 'flow-synthetic', versionId: 'fver-synthetic', number: 1, publishedAt: '2026-12-01T00:00:00Z' } as unknown as FlowPublic;
  const p = plan();
  createImport(db.flowSnapshot('owner-6'), p, flow, { choice: { ...waiting, selected: d.steps.map(s => s.id) }, folderName: '시험', today: TODAY }, STAMP, undefined, true);
  db.commitFlow('owner-6', p, 'req-import', '0'.repeat(64), 'import.create');
  const a = await device(db);
  try {
    await a.flush();
    const imp = db.flowSnapshot('owner-6').imports[0], run = { id: imp.id, flow: imp.flow_ref.flow };
    const ms = a.getTasks().find(t => t.title === '시험 날')!.id, folder = a.getTask(ms)!.folder_id!;
    await a.commitOps([move(a, ms, '2026-12-15')]);
    const water = a.getRepeats().find(r => r.title === '화분 물 주기')!, stretch = a.getRepeats().find(r => r.title === '스트레칭')!;
    const words = a.getRepeats().find(r => r.title === '단어 외우기' && !r.deleted_at)!;
    assert.ok(water && stretch && words, 'two ordinary repeats and the rule\'s repeat');
    assert.equal((water.own_values as { section?: unknown } | null | undefined)?.section, undefined, 'a repeat row holds no 묶음 (the database refuses it)');
    await a.commitOps([buildOccurrenceCheckOp({ id: stretch.id }, '2026-12-08', true, TODAY)]);
    await a.flush();
    assert.equal(a.getHeld().length, 0);

    const tasks = a.getTasks().filter(t => t.folder_id === folder), repeats = a.getRepeats().filter(r => r.folder_id === folder);
    const skip = new Set(liveSeries(a).map(s => s.projection_id));
    assert.ok(skip.has(words.id), 'the rule shows 단어 외우기');
    const sections = importedRepeatSections(run, tasks, repeats, skip);
    assert.deepEqual([...sections.entries()].sort(), [[stretch.id, '아침'], [water.id, '아침']].sort(), 'both ordinary repeats; not the rule\'s');
    const removal = planSectionRemove(tasks, repeats, a.getOccurrences(), '아침', new Set(imp.items.map(i => i.id)), sections);
    assert.deepEqual(removal.openFlowRepeats.map(r => r.title).sort(), ['스트레칭', '화분 물 주기']);
    assert.deepEqual(removal.openFlowTasks.map(t => t.title), ['물뿌리개 사기']);
    assert.deepEqual(planSectionRemove(tasks, repeats, a.getOccurrences(), '아침', new Set(imp.items.map(i => i.id))).openFlowRepeats, [], 'before r5c: none found');
    const stopping = removal.openFlowRepeats.filter(r => repeatStopDay(r, a.getOccurrences(), a.getRecordNotes?.() ?? [], TODAY)).length;
    assert.equal(stopping, 1, '스트레칭 holds a record');
    const html = renderToStaticMarkup(React.createElement(SectionRemoveSheet, { folderTitle: '시험', sectionLabel: '아침', plan: removal, stopping, readOnly: false, onConfirm: noop, close: noop }));
    assert.match(html, /안 끝낸 Flow 일 2개는 휴지통으로 가요/, '물뿌리개 사기 and 화분 물 주기');
    assert.match(html, /기록이 있는 반복 1개는 멈추기만 해요/);
    assert.match(html, /role="dialog"[^>]*aria-modal="true"/);
  } finally { a.close(); }
});

test('r5c 3 (P2): moving a dated 이정표 counts the repeats its rules placed again as moved (알림 and 보기), not as 그대로', async () => {
  const { db } = server();
  const a = await device(db);
  try {
    const put = putV14Ops({ folders: a.getFolders(), tasks: a.getTasks(), repeats: a.getRepeats() }, { draft, choice: waiting, folderName: '시험', today: TODAY },
      CLOCK, undefined, { series: true });
    await a.commitOps(put.ops);
    const ms = a.getTasks().find(t => t.title === '시험 날')!.id, folder = a.getTask(ms)!.folder_id!;
    await a.commitOps([move(a, ms, '2026-12-15')]);
    const inFolder = () => [a.getTasks().filter(t => t.folder_id === folder), a.getRepeats().filter(r => r.folder_id === folder)] as const;
    const plan = planMilestoneMove(...inFolder(), ms, '2026-12-20', TODAY)!;
    assert.equal(plan.stayedRepeats.length, 2, 'before r5c: 반복 2개는 그대로');
    const before = new Map(liveSeries(a).map(s => [s.id, s.projection_id] as const)), repeatsBefore = new Map(a.getRepeats().map(r => [r.id, r]));
    await a.commitOps([move(a, ms, '2026-12-20')]);
    const shown = withMovedRepeats(plan, seriesMovedRepeats(before, a.getAnchorSeries?.() ?? [], repeatsBefore, new Map(a.getRepeats().map(r => [r.id, r]))));
    // 단어 외우기 starts 7 days before; 모의고사 (매주 토, to the day before) keeps its first Saturday and moves its end
    assert.deepEqual(shown.movedRepeats.map(m => [m.repeat.title, m.oldDate, m.newDate, m.oldEnd, m.newEnd]).sort(),
      [['단어 외우기', '2026-12-08', '2026-12-13', null, null], ['모의고사', '2026-12-12', '2026-12-12', '2026-12-14', '2026-12-19']].sort());
    assert.equal(shown.stayedRepeats.length, 0);
    assert.equal(shown.toast.line2, '같이 움직인 일 3', '수험표 챙기기 and the two repeats; nothing 그대로');
    const html = renderToStaticMarkup(React.createElement(ChangeViewSheet, { plan: shown, linkedInSheet: new Map(), onLinkPinned: noop, onCancelLink: noop, onUndo: noop, readOnly: false, close: noop }));
    assert.match(html, /같이 움직인 일 3/);
    assert.equal(html.match(/data-v14-moved-repeat=/g)?.length, 2);
    assert.match(html, /모의고사 · 반복<\/span><span class="lnDate">끝 <span class="lnOld">/, 'its end is what moved');
    assert.doesNotMatch(html, /그대로/);
  } finally { a.close(); }
});

test('r5c 4 (P2): while a sheet or confirm (role=dialog aria-modal) is open, the 바뀜 notice steps aside so it never covers the sheet', () => {
  const css = readFileSync(require.resolve('../v14-ui.module.css'), 'utf8');
  assert.match(css, /:global\(body:has\(\[role='dialog'\]\[aria-modal='true'\]\)\) \.toast2 \{ visibility: hidden; \}/);
  const toast = css.match(/\.toast2 \{[^}]*\}/)![0];
  assert.match(toast, /z-index: 28/, 'it sat over the sheets (TuToday overlay 15): hiding is what keeps their buttons reachable');
});

// ───────── r5d (Codex r5c browser re-check: the OPEN one and the new P1 of 500 repeats) ─────────
const drain = async (a: Store) => { for (let i = 0; i < 6; i++) await a.flush(); };

test('r5d 1 (r5c OPEN): a repeat taken away with its folder stops today even when today holds a memo; today lists no round of it; its records stay in 기록 보기 and 찾기', async () => {
  const { db, rows } = server();
  const a = await device(db);
  try {
    const folder = newFolderId(), words = newRepeatId();
    await a.commitOps([{ ...head(folder), kind: 'folder.put', row: { title: '영어', sort_key: 'a' } } as TuOp]);
    await a.commitOps([{ ...head(words), kind: 'repeat.put', row: { title: '단어 외우기', folder_id: folder, rule: { freq: 'daily' }, start_date: '2026-12-01', ends: { kind: 'none' } } } as TuOp]);
    await a.commitOps([buildOccurrenceEditOp({ id: words }, '2026-12-04', { status: 'done', percent: 100, done_on: '2026-12-04', memo: '발목 조심' })]);
    await a.commitOps([buildOccurrenceEditOp({ id: words }, TODAY, { memo: '오늘은 쉬어 감' })]);
    await drain(a);
    const today = () => projectRepeats(a.getRepeats(), a.getOccurrences(), TODAY, TODAY, TODAY).filter(r => r.repeat.id === words);
    assert.deepEqual(today().map(r => r.status), ['open'], 'before: today\'s round, a memo alone, is a to-do');
    assert.equal(repeatStopDay(a.getRepeats().find(r => r.id === words)!, a.getOccurrences(), [], TODAY), TODAY, 'stops today, not tomorrow (묶음 빼기 too)');

    await a.deleteFolder(folder, true);
    await drain(a);
    const r = rows().repeats!.find(x => x.id === words)!;
    assert.deepEqual([r.deleted_at, r.stopped_on], [null, TODAY]);
    assert.deepEqual(today(), [], 'today lists no round of it (no 폴더 없음 to-do)');
    assert.equal(rows().occurrences!.filter(o => o.repeat_id === words && !o.deleted_at).length, 2, 'both rows stay on it');
    // 기록 보기: the past record and today's memo are read as before
    const line = a.getRepeats().filter(x => x.id === words);
    const days = historyDays(line, a.getOccurrences(), '2026-12-01', TODAY, TODAY);
    assert.equal(days.get('2026-12-04')?.mark, 'full');
    assert.equal(days.get(TODAY)?.occurrence?.memo, '오늘은 쉬어 감');
    // 찾기: both memos found on their days
    const data = { tasks: a.getTasks(), folders: a.getFolders(), repeats: a.getRepeats(), occurrences: a.getOccurrences(), dayMemos: [], notes: [], today: TODAY };
    assert.deepEqual(sheetSearch('발목', data).map(h => [h.kind, h.target.id, h.target.day]), [['occ-memo', words, '2026-12-04']]);
    assert.deepEqual(sheetSearch('쉬어', data).map(h => [h.kind, h.target.day]), [['occ-memo', TODAY]]);
  } finally { a.close(); }
});

for (const fromTop of [false, true]) test((fromTop ? '상단' : '알림') + ' 되돌리기 restores all chunks of a folder delete including the stopped repeat', async () => {
  for (const n of fromTop ? [500, 1001] : [499, 500, 1001]) {
    const { db, rows } = server();
    const sent: string[][] = [];
    const a = await device(db, async req => { if (req.kind === 'apply') sent.push(...req.batch.commands.map(c => c.ops.map(op => op.kind))); return db.handle('owner-6', req); });
    try {
      const folder = newFolderId(), ids = Array.from({ length: n }, () => newRepeatId());
      await a.commitOps([{ ...head(folder), kind: 'folder.put', row: { title: '반복 ' + n, sort_key: 'a' } } as TuOp]);
      await a.commitOps(ids.map((id, i) => ({ ...head(id), kind: 'repeat.put',
        row: { title: '반복 ' + i, folder_id: folder, rule: { freq: 'daily' }, start_date: '2026-12-01', ends: { kind: 'none' } } }) as TuOp));
      await a.commitOps([buildOccurrenceCheckOp({ id: ids[0] }, '2026-12-04', true, TODAY)]);
      await drain(a);
      sent.length = 0;
      await a.deleteFolder(folder, true);
      await drain(a);
      const batch = rows().folders.find(f => f.id === folder)!.delete_batch!;
      const repeats = () => rows().repeats!.filter(r => r.folder_id === folder);
      assert.equal(repeats().filter(r => r.deleted_at && r.delete_batch === batch).length, n - 1, n + ': trashed with the folder');
      assert.equal(repeats().find(r => r.id === ids[0])!.stopped_on, TODAY, n + ': the one with a record stopped');
      assert.equal(sent.length, Math.ceil((n + 1) / 500), n + ': commands the delete took');
      if (fromTop) await a.undo();
      else await a.undo({ folderId: folder, deleteBatch: batch });
      await drain(a);
      assert.ok(!rows().folders.find(f => f.id === folder)!.deleted_at, n + ': the folder is back');
      assert.equal(repeats().filter(r => !r.deleted_at && !r.stopped_on).length, n, n + ': every repeat runs again in its folder');
      assert.equal(a.getHeld().length, 0, n + ': nothing held');
      assert.equal(a.getRepeats().filter(r => r.folder_id === folder && !r.deleted_at && !r.stopped_on).length, n, n + ': this device shows the same');
    } finally { a.close(); }
  }
});
