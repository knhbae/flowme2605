// 시각 알림 r3 규칙 4 → r4 원칙 4 (Codex r2 P1-10, P1-9; r3 P1-10): the settings screen shows only what the server answered.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import type { CommandReceipt, TuSendState } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuApplyResult, TuBatch, TuRequest } from '../../../../lib/flow/task-unit/model/wire';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { settleCommand } from './settings-receipt';

const OWNER = 'settings-receipt-20261207-synthetic';
const CLOCK = Date.parse('2026-12-07T01:00:00Z');
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function fakeStore(state: { receipts: Record<string, CommandReceipt | undefined>; send?: TuSendState }) {
  const subs = new Set<() => void>();
  const on = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
  return {
    store: { getCommandReceipt: (id: string) => state.receipts[id], subscribe: on, subscribeStatus: on, sendState: () => state.send ?? 'sending' },
    tell: () => { for (const f of [...subs]) f(); }, subs,
  };
}
/** A transport whose server refuses the commands `refuses` picks (its own check); the rest of the batch goes through. */
function refusingTransport(backend: TuMemoryBackend, refuses: (cmd: TuBatch['commands'][number]) => boolean) {
  return async (req: TuRequest) => {
    if (req.kind !== 'apply' || !req.batch.commands.some(refuses)) return backend.handle(OWNER, req);
    const kept = req.batch.commands.filter(c => !refuses(c));
    const reply = backend.handle(OWNER, { ...req, batch: { ...req.batch, commands: kept } }) as TuApplyResult;
    if (!reply.ok) throw new Error('apply ' + reply.reason);
    const served = [...reply.value.results];
    const results = req.batch.commands.flatMap(c => refuses(c)
      ? c.ops.map(op => ({ opId: op.opId, result: 'rejected' as const, reason: 'shape' as const }))
      : served.splice(0, c.ops.length));
    return { ...reply, value: { ...reply.value, results } };
  };
}
const notifications = (v: unknown) => (v as { notifications: Record<string, unknown> }).notifications;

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
  assert.equal(await settleCommand(fakeStore({ receipts: {}, send: 'sent' }).store, 'z', 20), 'unknown', 'an empty queue is not an answer');
});

test('r4 원칙 4 (Codex r3 P1-10): offline the watch is not cut and no clock runs; a refusal that comes once back still arrives', async () => {
  const state: { receipts: Record<string, CommandReceipt | undefined>; send?: TuSendState } = { receipts: {}, send: 'waiting' };
  const f = fakeStore(state);
  let answer: string | undefined;
  void settleCommand(f.store, 'late', 20).then(x => { answer = x; });
  await sleep(80); f.tell(); await sleep(0);
  assert.equal(answer, undefined, 'r3 answered "waiting" here and stopped listening');
  assert.ok(f.subs.size > 0, 'still listening');
  state.send = 'sending'; state.receipts.late = 'rejected'; f.tell(); await sleep(0);
  assert.equal(answer, 'refused');
  assert.equal(f.subs.size, 0);
  // Back online with no answer: the clock runs again.
  const g = fakeStore({ receipts: {}, send: 'waiting' });
  let late: string | undefined;
  void settleCommand(g.store, 'y', 20).then(x => { late = x; });
  await sleep(40); assert.equal(late, undefined);
  (g.store as { sendState: () => TuSendState }).sendState = () => 'sending'; g.tell();
  await sleep(60); assert.equal(late, 'unknown');
  // The screen closed: it stops listening.
  const h = fakeStore({ receipts: {}, send: 'waiting' }), closing = new AbortController();
  const gone = settleCommand(h.store, 'z', 20, closing.signal);
  closing.abort();
  assert.equal(await gone, 'unknown');
  assert.equal(h.subs.size, 0);
});

test('r3 규칙 4 (P1-10): two saves in one batch, the server refuses one; each gets its own answer and the screen keeps the server value', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: refusingTransport(backend, cmd => cmd.ops.some(op => op.kind === 'settings.set' && op.value.notifications?.leadMinutes === 30)),
    wait: async () => {},
  });
  try {
    const lead = await store.updateSettingsTracked!({ notifications: { leadMinutes: 30 } }, store.settingsBase!());
    const morning = await store.updateSettingsTracked!({ notifications: { morningTime: '07:00' } }, store.settingsBase!());
    assert.notEqual(lead, morning, 'one command each (not merged)');
    const answers = Promise.all([settleCommand(store, lead, 5000), settleCommand(store, morning, 5000)]);
    await store.flush();
    assert.deepEqual(await answers, ['refused', 'sent']);
    assert.deepEqual([store.getCommandReceipt(lead), store.getCommandReceipt(morning)], ['rejected', 'applied']);
    for (const shown of [notifications(store.getSettings()), notifications(store.getConfirmedSettings!())]) {
      assert.equal(shown.morningTime, '07:00');
      assert.equal(shown.leadMinutes, 10, 'the refused 30 is never laid over the screen (the server holds none: the default)');
    }
  } finally { store.close(); }
});

test('r4 원칙 4 (Codex r3 P1-10): offline the settings screen reads the server value, a reopen too; the late refusal and the late save both reach it', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const storage = new Map<string, string>(), database = memoryDatabase({ durable: true });
  let up = true;
  const start = () => createTuStore({
    owner: OWNER, database, autoSync: false, tabs: {}, now: () => CLOCK, online: () => up,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: refusingTransport(backend, cmd => cmd.ops.some(op => op.kind === 'settings.set' && op.value.notifications?.morning === false)),
    wait: async () => {},
  });
  const store = await start();
  let reopened: Awaited<ReturnType<typeof start>> | undefined;
  try {
    await store.updateSettingsTracked!({ notifications: { morningTime: '07:00' } }, store.settingsBase!());
    await store.flush();
    // r3's model: the screen took the new value before the receipt and a reopen read the unsent value (server true, screen false).
    up = false;
    const off = await store.updateSettingsTracked!({ notifications: { morning: false } }, store.settingsBase!());
    let answer: string | undefined;
    void settleCommand(store, off, 20).then(x => { answer = x; });
    await store.flush();
    assert.equal(store.sendState!(['account']), 'waiting', '저장 대기');
    assert.equal(notifications(store.getSettings()).morning, false, 'the overlay other screens read has it');
    assert.equal(notifications(store.getConfirmedSettings!()).morning, true, 'the settings screen reads the server value');
    await sleep(60);
    assert.equal(answer, undefined, 'still listening offline');
    up = true; await store.flush(); await sleep(0);
    assert.equal(answer, 'refused', 'the refusal that came once back reaches the open screen');
    assert.deepEqual([notifications(store.getSettings()).morning, notifications(store.getConfirmedSettings!()).morning], [true, true]);
    // Saved offline, then the screen (and the app) closed and opened again before it went.
    up = false;
    const lead = await store.updateSettingsTracked!({ notifications: { leadMinutes: 30 } }, store.settingsBase!());
    await store.flush();
    store.close();
    reopened = await start();
    assert.equal(reopened.sendState!(['account']), 'waiting');
    assert.equal(notifications(reopened.getConfirmedSettings!()).leadMinutes, 10, 'a reopen does not read the unsent 30 as saved');
    assert.equal(notifications(reopened.getConfirmedSettings!()).morningTime, '07:00');
    const before = reopened.getConfirmedSettings!();
    let told = 0; const stop = reopened.subscribe(() => { told++; });
    up = true; await reopened.flush(); stop();
    assert.equal(reopened.getCommandReceipt(lead), 'applied');
    assert.equal(notifications(reopened.getConfirmedSettings!()).leadMinutes, 30, 'once the server took it, the screen shows it');
    assert.ok(told > 0 && reopened.getConfirmedSettings!() !== before, 'the screen is told (the shown value is unchanged, only the server one)');
  } finally { (reopened ?? store).close(); }
});

test('r4 원칙 4 (P1-10, P1-9): the settings screen reads the confirmed value only and says 저장 대기; a failed lookup is not "off"', () => {
  const src = readFileSync(new URL('./AlarmSettings.tsx', import.meta.url), 'utf8');
  assert.ok(!/setPrefs|useState<NotificationPreferences>/.test(src), 'no copy of the settings that the screen changes before the receipt');
  assert.ok(src.includes('const confirmed = () => store.getConfirmedSettings?.() ?? store.getSettings?.();'));
  assert.ok(src.includes('useSyncExternalStore(store.subscribe, confirmed, confirmed)'), 'read again on every store change');
  assert.ok(src.includes("{waiting && <p role=\"status\" className={a.note} data-alarm-waiting=\"\">{SAVE_WAITING}</p>}"));
  assert.ok(src.includes('settleCommand(store, id, undefined, signal)'), 'listens until the screen closes');
  const detail = readFileSync(new URL('../today/TaskDetail.tsx', import.meta.url), 'utf8');
  assert.ok(detail.includes('store.getConfirmedSettings?.() ?? store.getSettings?.()'), 'the task alarm line reads the server settings too');
  // r3 규칙 4 (Codex r2 P1-9)
  assert.ok(src.includes("export const DEVICE_UNKNOWN = '이 기기 알림 상태를 확인하지 못했어요. 다시 확인해 주세요.'"));
  assert.ok(src.includes(': lookupFailed ? DEVICE_UNKNOWN'), 'the help line says the lookup failed');
  assert.ok(/lookupFailed\s*\?\s*<button[^>]*onClick=\{\(\) => void recheck\(\)\} data-alarm-recheck="">다시 확인<\/button>/.test(src), 'the switch gives way to 다시 확인');
  assert.ok(src.includes('() => { if (!signal.aborted) { setDevice(null); setLookupFailed(true); } }'), 'a failed lookup is not { on: false }');
  assert.ok(!/catch\s*\(\)\s*=>\s*\(?\{\s*on:\s*false/.test(src));
});

test('r5 원칙 2, P2-17, 원칙 1 (Codex r4 P1-4, P2-17, P0-1): the quiet editor keeps what it opened on; chips compare with the latest choice; no 08:00-only mode', () => {
  const src = readFileSync(new URL('./AlarmSettings.tsx', import.meta.url), 'utf8');
  assert.ok(src.includes('const seen = { from: prefs.quietFrom, to: prefs.quietTo, base: shown };'), 'the version seen at open (r6: the one on screen)');
  assert.ok(src.includes("save({ ...(from !== seen.from ? { quietFrom: from } : {}), ...(to !== seen.to ? { quietTo: to } : {}) },") && src.includes('seen.base);'),
    'only the ends changed here, on that version');
  assert.ok(src.includes('store.updateSettingsTracked({ notifications: patch }, base)'));
  assert.ok(src.includes('if (t !== latest().morningTime) save(') && src.includes('if (m !== latest().leadMinutes) save('), 'a tap back to the server value while the first waits is sent');
  assert.ok(src.includes('const latest = () => notificationPreferences(store.getSettings?.()?.notifications'));
  assert.ok(!/LEGACY_MORNING|MORNING_SOON|오전 8:00만|오전 8:00에만/.test(src), 'every morning time can be picked; nothing promises an 08:00-only send');
  assert.ok(src.includes('const mornings = withCurrent(MORNING_CHOICES, prefs.morningTime, byText);'));
});