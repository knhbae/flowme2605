// 반복 지우기 notice (12/8, Codex review P1-4): the notice under the change said '반복을 지웠어요' while the line above said the
// server stopped it. Once the server has the delete the notice reads what it did (repeat/stop-day repeatDeletedNow). No DOM:
// D4Snackbar drawn with a stand-in store, as focus-retry-next14d.test.tsx does.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { startSendWatch } from '../../../../lib/flow/task-unit/compute/send-watch';
import type { TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { NO_RECORDS, repeatDeletedNow, repeatDeletedText } from '../../../../lib/flow/task-unit/repeat/stop-day';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { D4Snackbar } = req('../today/D4Snackbar') as typeof import('../today/D4Snackbar');

test('P1-4: 반복 지우기 the server stopped: the notice says 보내는 중, then that it stopped (not 반복을 지웠어요); a trashed one says it went', () => {
  let state: 'sending' | 'sent' = 'sending';
  const trashed = { id: 'repeat-1', deleted_at: '2026-12-08T01:00:00.000Z', stopped_on: null };
  let row: Pick<TuRepeat, 'id' | 'deleted_at' | 'stopped_on'> = trashed;
  const store = {
    owner: 'o', deviceId: 'd', readOnly: false, durable: true, getTask: () => undefined, getTasks: () => [], getDayRecords: () => [], getRecordNotes: () => [],
    getRepeats: () => [row], getFolders: () => [], subscribe: () => () => {}, subscribeStatus: () => () => {}, getCommandReceipt: () => 'applied',
    getPendingIds: () => new Set<string>(), getHeld: () => [], getRejected: () => new Map(), sendState: () => state,
  } as unknown as TuStore;
  // As RepeatRowV4 / TaskDetail send it: this device read no record, so its first word is the trash.
  const shown = { n: 1, text: repeatDeletedText(NO_RECORDS), settled: () => repeatDeletedNow(store.getRepeats().find(r => r.id === 'repeat-1')),
    undo: { firstOpId: 'op-1' }, watch: startSendWatch(store, ['repeat-1'], 'op-1') };
  const draw = () => renderToStaticMarkup(React.createElement(D4Snackbar, { store, view: () => {}, today: '2026-12-08', initialShown: shown }));
  assert.ok(draw().includes('>보내는 중이에요<'), draw());
  state = 'sent';
  row = { ...trashed, deleted_at: null, stopped_on: '2026-12-08' };
  const stopped = draw();
  assert.ok(stopped.includes('>기록이 있어서 지우지 않고 멈췄어요<') && !stopped.includes('반복을 지웠어요'), stopped);
  row = trashed;
  assert.ok(draw().includes('>반복을 지웠어요<'));
});
