// 시각 알림 r3 규칙 4 (Codex r2 P1-10, P1-9): the settings screen shows only what the server answered for that very command.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import type { CommandReceipt, TuSendState } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuApplyResult, TuBatch } from '../../../../lib/flow/task-unit/model/wire';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { settleCommand } from './settings-receipt';

const OWNER = 'settings-receipt-20261207-synthetic';
const CLOCK = Date.parse('2026-12-07T01:00:00Z');

function fakeStore(state: { receipts: Record<string, CommandReceipt | undefined>; send?: TuSendState }) {
  const subs = new Set<() => void>();
  const on = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
  return {
    store: { getCommandReceipt: (id: string) => state.receipts[id], subscribe: on, subscribeStatus: on, sendState: () => state.send ?? 'sending' },
    tell: () => { for (const f of [...subs]) f(); }, subs,
  };
}

test('r3 규칙 4 (P1-10): each save waits for its own command; a sibling refused does not mark it refused', async () => {
  const state: { receipts: Record<string, CommandReceipt | undefined>; send?: TuSendState } = { receipts: {} };
  const f = fakeStore(state);
  const a = settleCommand(f.store, 'cmd-a', 1000), b = settleCommand(f.store, 'cmd-b', 1000);
  state.receipts['cmd-b'] = 'rejected'; f.tell();
  assert.equal(await b, 'refused');
  state.receipts['cmd-a'] = 'applied'; f.tell();
  assert.equal(await a, 'sent');
  assert.equal(f.subs.size, 0, 'both stopped listening');
  for (const [receipt, out] of [['noop', 'sent'], ['kept-other', 'refused'], ['unknown', 'unknown']] as const) {
    const g = fakeStore({ receipts: { x: receipt } });
    assert.equal(await settleCommand(g.store, 'x', 1000), out, receipt);
  }
  // No answer yet: 'waiting' when the account row waits on this device, 'unknown' when time runs out (never 'sent').
  assert.equal(await settleCommand(fakeStore({ receipts: {}, send: 'waiting' }).store, 'y', 1000), 'waiting');
  assert.equal(await settleCommand(fakeStore({ receipts: {}, send: 'sent' }).store, 'z', 20), 'unknown', 'an empty queue is not an answer');
});

test('r3 규칙 4 (P1-10): two saves in one batch, the server refuses one; each gets its own answer and the screen keeps the server value', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const storage = new Map<string, string>();
  // The server refuses any save of leadMinutes 30 (its own check); the rest of the batch goes through.
  const refuses = (cmd: TuBatch['commands'][number]) => cmd.ops.some(op => op.kind === 'settings.set' && op.value.notifications?.leadMinutes === 30);
  const store = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => {
      if (req.kind !== 'apply' || !req.batch.commands.some(refuses)) return backend.handle(OWNER, req);
      const kept = req.batch.commands.filter(c => !refuses(c));
      const reply = backend.handle(OWNER, { ...req, batch: { ...req.batch, commands: kept } }) as TuApplyResult;
      if (!reply.ok) throw new Error('apply ' + reply.reason);
      const served = [...reply.value.results];
      const results = req.batch.commands.flatMap(c => refuses(c)
        ? c.ops.map(op => ({ opId: op.opId, result: 'rejected' as const, reason: 'shape' as const }))
        : served.splice(0, c.ops.length));
      return { ...reply, value: { ...reply.value, results } };
    },
    wait: async () => {},
  });
  try {
    const lead = await store.updateSettingsTracked!({ notifications: { leadMinutes: 30 } });
    const morning = await store.updateSettingsTracked!({ notifications: { morningTime: '07:00' } });
    assert.notEqual(lead, morning, 'one command each (not merged)');
    const answers = Promise.all([settleCommand(store, lead, 5000), settleCommand(store, morning, 5000)]);
    await store.flush();
    assert.deepEqual(await answers, ['refused', 'sent']);
    assert.deepEqual([store.getCommandReceipt(lead), store.getCommandReceipt(morning)], ['rejected', 'applied']);
    const shown = store.getSettings().notifications as Record<string, unknown>;
    assert.equal(shown.morningTime, '07:00');
    assert.equal(shown.leadMinutes, 10, 'the refused 30 is never laid over the screen (the server holds none: the default)');
  } finally { store.close(); }
});

test('r3 규칙 4 (P1-9): a device lookup that failed is its own state with 다시 확인, never "off"', () => {
  const src = readFileSync(new URL('./AlarmSettings.tsx', import.meta.url), 'utf8');
  assert.ok(src.includes("export const DEVICE_UNKNOWN = '이 기기 알림 상태를 확인하지 못했어요. 다시 확인해 주세요.'"));
  assert.ok(src.includes(': lookupFailed ? DEVICE_UNKNOWN'), 'the help line says the lookup failed');
  assert.ok(/lookupFailed\s*\?\s*<button[^>]*onClick=\{\(\) => void recheck\(\)\} data-alarm-recheck="">다시 확인<\/button>/.test(src), 'the switch gives way to 다시 확인');
  assert.ok(src.includes('() => { if (!signal.aborted) { setDevice(null); setLookupFailed(true); } }'), 'a failed lookup is not { on: false }');
  assert.ok(!/catch\s*\(\)\s*=>\s*\(?\{\s*on:\s*false/.test(src));
});
