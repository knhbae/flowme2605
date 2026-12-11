// 시각 알림 r6 (Codex r5, 마지막 좁은 라운드): the app half. Round editors and settings editors keep the version seen when they
// opened (1, 2), the old settings undo form is dropped on open (3), and 자세히 says '알리지 않아요' only for what the server holds
// (9). The SQL half is in lib/flow/task-unit/notify/alarm-sql-static.test.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { newBatchId, newCmdId, newDeviceId, newOpId, newRepeatId, newTaskId } from './ids';
import type { TuOp } from './ops';
import { isTuApplyResult } from './wire';
import { occurrenceItemMemoOp } from '../actions/item-memo-commands';
import { ALARM_WAITING, alarmKeyOf, alarmLine } from '../compute/alarm-plan';
import { notificationPreferences } from '../compute/notification-plan';
import { createFromLine, draftFromLine, getDraft, occurrenceOf, setOccurrence, splitSeries } from '../repeat/commands';
import { buildOccurrenceEditOp } from '../repeat/edit-model';
import { activeSeriesFor } from '../repeat/engine';
import { onceBaseBook } from '../repeat/once-base';
import { resolveRepeatOccurrence } from '../repeat/projection';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase, type TuDatabase } from '../store/idb';
import { seenSeq } from '../store/memory-store';

const TODAY = '2026-12-07';
const CLOCK = Date.parse(TODAY + 'T01:00:00Z');
const OWNER = 'alarm-r6-synthetic';
const PLACE = { do_unit: 'day' as const, do_date: TODAY, do_time: '14:00', sort_key: 'J', folder_id: null, parent_id: null };
const B = newDeviceId();
const src = (path: string) => readFileSync(join(process.cwd(), path), 'utf8').replace(/\r/g, '');

type Sent = { batch: { commands: { ops: TuOp[] }[] } };
async function open(backend: TuMemoryBackend, o: { database?: TuDatabase; storage?: Map<string, string>; sent?: Sent[];
  hold?: () => boolean } = {}) {
  const storage = o.storage ?? new Map<string, string>();
  return createTuStore({
    owner: OWNER, database: o.database ?? memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => {
      if (req.kind === 'apply') { if (o.hold?.()) return new Promise(() => {}); o.sent?.push(req as never); }
      return backend.handle(OWNER, req);
    }, wait: async () => {},
  });
}
function fromB(backend: TuMemoryBackend, op: Record<string, unknown>) {
  const r = backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: B,
    commands: [{ cmdId: newCmdId(), ops: [{ opId: newOpId(), at: CLOCK - 1_000, ...op } as TuOp] }] } });
  assert.ok(isTuApplyResult(r) && r.ok, JSON.stringify(r));
  return r.value.results[0].result;
}

test('r6 원칙 2 (Codex r5 1): the legacy round editor saves on the version it opened on; B\'s 16:00 saved meanwhile stays', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const sent: Sent[] = [];
  const store = await open(backend, { sent });
  try {
    const id = newTaskId();
    await createFromLine(store, id, { ...draftFromLine(store, id, '약 먹기', PLACE, TODAY, true) }, undefined, true);
    await store.flush();
    const rep = store.getRepeats()[0];
    await setOccurrence(store, rep, TODAY, { memo: 'a' });
    await store.flush();
    // 시각 바꾸기 opens: RepeatList keeps seenSeq(occurrence) then.
    const seen = seenSeq(occurrenceOf(store, rep.id, TODAY));
    assert.ok(seen > 0);
    // B saves 16:00; A's next pull (any flush) brings it in while A's editor is still open.
    assert.equal(fromB(backend, { kind: 'occ.put', id: rep.id, day: TODAY, base: seen, value: { time: '16:00' } }), 'applied');
    await store.flush();
    assert.ok(occurrenceOf(store, rep.id, TODAY)!.seq > seen, 'A holds the later version now');
    sent.length = 0;
    await setOccurrence(store, rep, TODAY, { time: '14:30' }, seen);
    await store.flush();
    assert.deepEqual(sent.flatMap(r => r.batch.commands.flatMap(c => c.ops.map(o => (o as { base: number }).base))), [seen], 'sent on the version seen at open');
    const server = backend.inspectBackup(OWNER).rows.occurrences!.find(o => o.repeat_id === rep.id && o.day === TODAY)!;
    assert.equal(server.time?.slice(0, 5), '16:00', "B's time is not overwritten");
  } finally { store.close(); }
});

test('r6 확인 (Codex r6 1, two devices): B splits the series and writes the new round\'s memo while A\'s \'이번만 메모\' is open; B\'s memo stays', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const a = await open(backend), b = await open(backend);
  const DAY = '2026-12-08', id = newRepeatId();
  try {
    await a.commitOps([{ kind: 'repeat.put', id, opId: newOpId(), at: CLOCK,
      row: { title: 'series', memo: 'all days', rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' } } } as unknown as TuOp]);
    await a.flush();
    await b.flush();
    const round = (store: typeof a) => {
      const rs = store.getRepeats(), os = store.getOccurrences();
      return resolveRepeatOccurrence(rs, os, activeSeriesFor(rs.find(r => r.id === id)!, rs, os, DAY), DAY, DAY);
    };
    // A starts writing in the box: the book keeps the version on screen (no row yet: 0).
    const book = onceBaseBook(), before = round(a);
    book.see('memo', DAY, before.occurrence);
    // B splits from that day and writes the new series' round memo; A pulls it while its draft is still open.
    const rb = round(b).repeat;
    await splitSeries(b, rb, DAY, { ...getDraft(rb), start_date: DAY, title: 'new series' });
    await b.flush();
    const moved = round(b);
    assert.notEqual(moved.repeat.id, id, 'the round now belongs to the new series');
    await b.commitOps([buildOccurrenceEditOp(moved.repeat, DAY, { memo: 'B-new' }, moved.occurrence)]);
    await b.flush();
    await a.flush();
    const later = round(a);
    assert.deepEqual([later.repeat.id, later.occurrence?.memo], [moved.repeat.id, 'B-new']);
    // A saves its draft (TaskDetail saveOccMemo): the new owner, the version kept at the start — not B's.
    const base = book.base('memo', DAY);
    assert.equal(base, seenSeq(before.occurrence), 'the version seen when writing started, found after the split');
    assert.ok(later.occurrence!.seq > base!, "B's version is later");
    await a.commitOps([buildOccurrenceEditOp(later.repeat, DAY, { memo: 'A-old-draft' }, later.occurrence, base)]);
    await a.flush();
    const server = backend.inspectBackup(OWNER).rows.occurrences!.find(o => o.repeat_id === moved.repeat.id && o.day === DAY)!;
    assert.equal(server.memo, 'B-new', "B's memo is not written over");
    assert.equal(a.getHeld().length, 1, "A's draft is kept on A (held), not lost");
  } finally { a.close(); b.close(); }
  const detail = src('components/flow/task-unit/today/TaskDetail.tsx');
  assert.ok(detail.includes('const [onceBases] = useState(onceBaseBook);'));
  assert.ok(detail.includes('const seeOnce = (box: string) => onceBases.see(box, effectiveDayRef.current, occurrence);'));
  assert.ok(detail.includes('const onceBase = (box: string) => onceBases.base(box, effectiveDayRef.current);'), 'kept by box and day, not by series');
});

test('r6 원칙 2 (Codex r5 1): every round editor keeps the base from when it opened', () => {
  const list = src('components/flow/task-unit/repeat/RepeatList.tsx');
  assert.ok(list.includes('setEdit(kind);setError(\'\');setScope(null);seen.current=seenSeq(occurrence);'), 'legacy row: kept at open');
  assert.ok(list.includes("setOccurrence(store,repeat,day,{percent,status:percent===100?'done':'open'},seen.current)"), 'progress');
  assert.ok(list.includes("setOccurrence(store,repeat,day,scope==='title'?{title_snapshot:value}:{time:value||null},seen.current)"), 'title and time');
  assert.ok(!list.includes('titleBase'), 'the title-only base is gone');
  const v4 = src('components/flow/task-unit/repeat/RepeatRowV4.tsx');
  assert.ok(v4.includes('progressBaseRef.current = seenSeq(occurrence);') && v4.includes('progressBaseRef.current,'), 'V4 progress sheet');
  const detail = src('components/flow/task-unit/today/TaskDetail.tsx');
  assert.ok(detail.includes("buildOccurrenceEditOp(occOwner, day, { memo: next }, cur, onceBase('memo'))"), "'이번만 메모'");
  assert.ok(detail.includes("occurrenceItemMemoOp(occOwner, day, cur, itemId, text, undefined, onceBase('item:' + itemId))"), 'a sub-task\'s once memo');
  assert.equal(detail.split("onFocus={() => { if (occMemoDraft === null) seeOnce('memo'); }}").length, 3, 'both memo boxes record at first focus');
  assert.ok(detail.includes("onceFocus={() => seeOnce('item:' + item.id)}"));
  const item = src('components/flow/task-unit/today/RepeatItemMemo.tsx');
  assert.equal(item.split('onFocus={() => { if (onceDraft === null) p.onceFocus?.(); }}').length, 3);
  // The item memo op takes the base it is given, not the copy's.
  const rep = { id: 'r1', checklist: [{ id: 'i1', title: '물', done: false }] } as never;
  const occ = { seq: 9, ext: {} } as never;
  const op = occurrenceItemMemoOp(rep, TODAY, occ, 'i1', '반 컵', true, 4) as { base: number } | null;
  assert.equal(op?.base, 4);
  assert.equal((occurrenceItemMemoOp(rep, TODAY, occ, 'i1', '반 컵', true) as { base: number } | null)?.base, 9);
});

test('r6 원칙 2 (Codex r5 2): an account settings form saves on the version it opened on; B\'s change stays (kept-other)', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const store = await open(backend);
  try {
    await store.updateSettings({ notifications: { morningTime: '07:30' } }, store.settingsBase!());
    await store.flush();
    const openedBase = store.settingsBase!();
    assert.equal(fromB(backend, { kind: 'settings.set', id: 'account', base: openedBase, value: { notifications: { morning: false } } }), 'applied');
    await store.flush();
    assert.ok(store.settingsBase!() > openedBase, 'the store holds the later version now');
    await store.updateSettings({ notifications: { morning: true } }, openedBase);
    await store.flush();
    const n = backend.inspectBackup(OWNER).rows.preferences![0].settings.notifications as Record<string, unknown>;
    assert.equal(n.morning, false, "B's switch is not overwritten by the form opened earlier");
  } finally { store.close(); }
});

test('r6 원칙 2 (Codex r5 2): every settings editor passes the version it showed; the store has no default', () => {
  const port = src('lib/flow/task-unit/model/store-port.ts'), create = src('lib/flow/task-unit/store/create-store.ts');
  assert.ok(port.includes('updateSettings(value:TuSettingsPatch,base:number):Promise<void>;'));
  assert.ok(port.includes('updateSettingsTracked?(value:TuSettingsPatch,base:number):Promise<string>;'));
  assert.ok(create.includes("updateSettings:(value,base)=>commit([{...head('account'),kind:'settings.set',base,value}])"));
  assert.ok(create.includes('async updateSettingsTracked(value,base){') && !create.includes('base=snapshot.meta.cursor'), 'no latest-cursor default');
  const form = src('components/flow/task-unit/settings/NotificationSettings.tsx');
  assert.ok(form.includes('const [openedBase]=useState(()=>store.settingsBase?.()??0);') && form.includes('store.updateSettings({notifications:patch},openedBase)'));
  const alarm = src('components/flow/task-unit/settings/AlarmSettings.tsx');
  assert.ok(alarm.includes('const shown = useSyncExternalStore(store.subscribe, version, version);'), 'switches and chips: the version on screen');
  assert.ok(alarm.includes('morningSeen.current = shown; setPicker('), 'the morning picker keeps the version at open');
  assert.ok(alarm.includes("save({ morningTime: t }, '아침 요약 시각을 바꿨어요 · ' + clockLabel(t), morningSeen.current)"));
  // save(patch, said, base) needs its base (tsc); the switches and lead chips give the version on screen, the quiet picker its own.
  assert.ok(alarm.includes('function save(patch: Partial<NotificationPreferences>, said: string, base: number) {'));
  assert.equal(alarm.split(', shown))}').length + alarm.split(', shown); }}>').length - 2, 4, 'three switches and the lead chips');
  assert.ok(alarm.includes('const seen = { from: prefs.quietFrom, to: prefs.quietTo, base: shown };') && alarm.includes('seen.base);'));
  const account = src('components/flow/task-unit/daily/DailyScreens.tsx');
  // 메뉴 3차 O1 (12/11): 계정's 표시 이름 editor is gone, so it sends no settings change at all.
  assert.ok(!account.includes('updateSettings(') && !account.includes('displayName'));
});

test('r6 (Codex r5 3): a settings undo in the old form saved before the update is dropped on open; the new form stays', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const database = memoryDatabase({ durable: true }), storage = new Map<string, string>();
  const first = await open(backend, { database, storage });
  await first.updateSettings({ notifications: { morningTime: '07:30' } }, first.settingsBase!());
  await first.flush();
  first.close();
  const kept = (await database.read()).meta.undo.at(-1)!;
  assert.equal(kept.ops[0].kind, 'settings.set', 'the new form');
  const oldOp = newOpId();
  await database.change('meta', s => {
    s.meta.undo = [...s.meta.undo, { ops: [{ id: 'account', at: CLOCK, opId: newOpId(), kind: 'stage3.undo', undoOf: oldOp } as TuOp], firstOpId: oldOp }];
  });
  const sent: Sent[] = [];
  const second = await open(backend, { database, storage, sent });
  try {
    const undo = (await database.read()).meta.undo;
    assert.equal(undo.length, 1);
    assert.ok(!undo.some(e => e.ops.some(op => op.kind === 'stage3.undo' && op.id === 'account')), 'the old form is gone');
    assert.equal(undo[0].firstOpId, kept.firstOpId, 'the new form is kept');
    await second.undo();
    await second.flush();
    const ops = sent.flatMap(r => r.batch.commands.flatMap(c => c.ops));
    assert.deepEqual(ops.map(op => op.kind), ['settings.set'], 'the undo sent is the new form');
  } finally { second.close(); }
  // Only an old one: nothing to undo, nothing sent.
  const onlyOld = memoryDatabase({ durable: true });
  const third = await open(backend, { database: onlyOld });
  third.close();
  await onlyOld.change('meta', s => {
    s.meta.undo = [{ ops: [{ id: 'account', at: CLOCK, opId: newOpId(), kind: 'stage3.undo', undoOf: oldOp } as TuOp], firstOpId: oldOp }];
  });
  const none: Sent[] = [];
  const fourth = await open(backend, { database: onlyOld, sent: none });
  try {
    assert.equal(fourth.peekUndo?.() ?? null, null);
    await fourth.undo();
    await fourth.flush();
    assert.equal(none.flatMap(r => r.batch.commands).length, 0);
  } finally { fourth.close(); }
  assert.ok(src('lib/flow/task-unit/store/create-store.ts').includes('forgetOldSettingsUndo(s);'));
});

test('r6 (Codex r5 9): alarmKeyOf says what the server rings a task by', () => {
  const t = { notify_off: false, status: 'open', do_unit: 'day', do_date: TODAY, do_time: '14:00:00', deleted_at: null };
  assert.equal(alarmKeyOf(undefined), '?', 'unknown: the screen copy is used');
  assert.equal(alarmKeyOf(null), '', 'the server has no such task');
  assert.ok(alarmKeyOf(t).startsWith('on|') && alarmKeyOf({ ...t, notify_off: true }).startsWith('off|'));
  assert.notEqual(alarmKeyOf(t), alarmKeyOf({ ...t, do_time: '15:00:00' }));
  assert.notEqual(alarmKeyOf(t), alarmKeyOf({ ...t, status: 'done' }));
  assert.notEqual(alarmKeyOf(t), alarmKeyOf({ ...t, deleted_at: 'x' }));
});

test('r6 (Codex r5 9): while a mute is still on its way, 자세히 shows the server\'s line with 저장 대기, not \'알리지 않아요\'', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  let hold = false;
  const store = await open(backend, { hold: () => hold });
  try {
    const id = newTaskId();
    await store.putTask(id, { title: '회의', ...PLACE });
    await store.flush();
    assert.equal(alarmKeyOf(store.getConfirmedTask!(id)), alarmKeyOf(store.getTask(id)!), 'settled: the same');
    hold = true;
    void store.flush();
    await store.commitOps([{ kind: 'task.set', group: 'notify', id, opId: newOpId(), at: CLOCK, base: store.getTask(id)!.seq, value: { notify_off: true } } as TuOp]);
    const screen = store.getTask(id)!, server = store.getConfirmedTask!(id)!;
    assert.deepEqual([screen.notify_off, server.notify_off], [true, false], 'the screen copy is muted; the server copy is not yet');
    const key = alarmKeyOf(server);
    const prefs = notificationPreferences({ timed: true, leadMinutes: 10 } as never);
    const line = alarmLine({ day: TODAY, time: screen.do_time, itemOff: key.startsWith('off|'), prefs, device: 'on', waiting: key !== alarmKeyOf(screen) })!;
    assert.notEqual(line.text, '이 할 일은 알리지 않아요');
    assert.equal(line.toggle, 'on', 'the switch shows what the server rings by');
    assert.equal(line.sub, ALARM_WAITING);
    // A task the server has not got yet: null, and the line waits too.
    const fresh = newTaskId();
    await store.putTask(fresh, { title: '새 일', ...PLACE });
    assert.equal(store.getConfirmedTask!(fresh), null);
    assert.equal(alarmKeyOf(store.getConfirmedTask!(fresh)), '');
  } finally { store.close(); }
  // A refused change kept on this device is the same case: the row keeps its server copy under the local one (getConfirmedTask
  // reads that), so the line follows the server until the change lands or is dropped.
  const detail = src('components/flow/task-unit/today/TaskDetail.tsx');
  assert.ok(detail.includes("itemOff: serverKnown ? serverAlarmKey.startsWith('off|') : taskRow.notify_off"));
  assert.ok(detail.includes('waiting: taskWaiting || (serverKnown && serverAlarmKey !== alarmKeyOf(taskRow)),'));
  assert.ok(detail.includes('const subscribeBoth = useCallback((fn: () => void) => { const a = store.subscribe(fn), b = store.subscribeStatus(fn);'), 'held and answered states redraw it');
  assert.ok(detail.includes("() => setNotify(taskAlarm.toggle === 'on')"), 'the switch acts on what it shows');
});
