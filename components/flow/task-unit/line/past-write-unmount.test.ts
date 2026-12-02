// 폰 달력 리뷰 FIX 1 (0cd00c6a): on a phone, a press on another day blurs the line being written and changes the day in one
// render, so a past day's list goes before its layout effect marks the written line done. The list's unmount cleanup now
// does the same marking (markPastWriteLine), so a line written on a past day is still that day's done task (V12-7).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { newTaskPlace } from '../../../../lib/flow/task-unit/actions/placement';
import { newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { markPastWriteLine } = req('./split-merge') as typeof import('./split-merge');

const past = '2026-12-01';
async function open() {
  const owner = 'past-write-unmount', backend = new TuMemoryBackend([owner]), saved = new Map<string, string>();
  return createTuStore({ owner, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {},
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, schemaVersion: 1, settings: {} },
    storage: { getItem: k => saved.get(k) ?? null, setItem: (k, v) => { saved.set(k, v); }, removeItem: k => { saved.delete(k); } }, transport: async r => backend.handle(owner, r), wait: async () => {} });
}

test('a line written on a past day (input journal, then blur) is marked done on that day once, even with no effect run', async () => {
  const s = await open();
  try {
    const tail = newTaskId();
    const place = newTaskPlace({ do_unit: 'day', do_date: past, folder_id: null, parent_id: null, sort_key: 'M' });
    s.beginEdit(tail);
    s.noteInput(tail, { text: '약국 들르기', caret: 6, base: 0, at: Date.now(), place }, false);
    s.endEdit(tail);
    // The blur's save shows the row at once, before any render: what the unmount cleanup reads.
    assert.equal(s.getTask(tail)?.status, 'open', 'saved on its day, not yet done (what the review found)');
    const marked = new Set<string>();
    await markPastWriteLine(s, tail, past, marked);
    assert.deepEqual([s.getTask(tail)!.status, s.getTask(tail)!.done_on, s.getTask(tail)!.do_date], ['done', past, past]);
    // Once: the effect and the cleanup share the set, and an unticked line is not ticked again.
    await s.setDone(tail, false, past);
    assert.equal(markPastWriteLine(s, tail, past, marked), null);
    assert.equal(s.getTask(tail)!.status, 'open');
  } finally { s.close(); }
});

test('nothing to mark: not a past day\'s list (PC and other days unchanged), or no task written on the line yet', async () => {
  const s = await open();
  try {
    const tail = newTaskId();
    const place = newTaskPlace({ do_unit: 'day', do_date: past, folder_id: null, parent_id: null, sort_key: 'M' });
    assert.equal(markPastWriteLine(s, tail, past, new Set()), null, 'an empty write line');
    s.beginEdit(tail);
    s.noteInput(tail, { text: '오늘 쓴 일', caret: 5, base: 0, at: Date.now(), place }, false);
    s.endEdit(tail);
    await s.flush();
    assert.equal(markPastWriteLine(s, tail, undefined, new Set()), null, 'no createDone: not a past day');
    assert.equal(s.getTask(tail)!.status, 'open');
  } finally { s.close(); }
});

test('TuLineList marks the past write line both while shown and when it goes', () => {
  const src = fs.readFileSync(path.join(__dirname, 'TuLineList.tsx'), 'utf8');
  assert.match(src, /useLayoutEffect\(\(\) => \{ void markPastWriteLine\(store, tail, props\.createDone, markedDone\.current\); \}\);/);
  const cleanup = src.slice(src.indexOf('useLayoutEffect(() => () => {'), src.indexOf('}, [store]);', src.indexOf('useLayoutEffect(() => () => {')));
  assert.ok(cleanup.indexOf('store.endEdit(active.current)') < cleanup.indexOf('markPastWriteLine('), 'saved first, then marked');
  assert.match(cleanup, /markPastWriteLine\(store, last\.tail, last\.props\.createDone, markedDone\.current\)/);
});
