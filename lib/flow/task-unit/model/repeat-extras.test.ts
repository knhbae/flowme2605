import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { newBatchId, newCmdId, newDeviceId, newOpId, newRepeatId, newTaskId } from './ids';
import type { TuOp } from './ops';
import {
  EXTRA_KEYS, isExtraValues, isOccurrenceOwnValues, isRepeatOwnValues, nextExtra, nextExtraTexts,
  readExtra, readExtraTexts, resolveRepeatExtras, TU_EXTRA_LIMIT, type ExtraFieldSpec,
} from './task-extra';
import { isTuApplyResult, isTuOp, isTuPullResult, type TuRequest } from './wire';
import { createFromLine, detachOps, draftFromLine, getDraft, occurrenceOf, remainingEnd, splitSeries } from '../repeat/commands';
import { buildRepeatSplitOp } from '../repeat/edit-model';
import { readRepeatDuration } from '../compute/time-grid';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore, type TuActiveStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';

const TODAY = '2026-11-26';
const DAY2 = '2026-11-27';
const CLOCK = Date.parse(TODAY + 'T10:00:00Z');
const OWNER = 'repeat-extras-20261126-synthetic';
const PLACE = { do_unit: 'day' as const, do_date: TODAY, do_time: '19:00', sort_key: 'J', folder_id: null, parent_id: null };

async function withFixture(
  work: (ctx: {
    store: TuActiveStore;
    backend: TuMemoryBackend;
    requests: TuRequest[];
    peerSend: (ops: TuOp[]) => void;
  }) => Promise<void>,
) {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const requests: TuRequest[] = [];
  const storage = new Map<string, string>();
  const peer = newDeviceId();
  const store = await createTuStore({
    owner: OWNER,
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    tabs: {},
    now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => { storage.set(k, v); },
      removeItem: k => { storage.delete(k); },
    },
    transport: async req => {
      requests.push(req);
      return backend.handle(OWNER, req);
    },
    wait: async () => {},
  });
  const peerSend = (ops: TuOp[]) => {
    const r = backend.handle(OWNER, {
      kind: 'apply',
      batch: {
        schema: 'flowme-tu-batch/1',
        epoch: 1,
        cursor: 0,
        batchId: newBatchId(),
        deviceId: peer,
        commands: [{ cmdId: newCmdId(), ops }],
      },
    });
    assert.ok(isTuApplyResult(r) && r.ok);
    assert.equal(r.value.results[0].result, 'applied');
  };
  try {
    await work({ store, backend, requests, peerSend });
  } finally {
    store.close();
  }
}

const taskExtraOp = (id: string, own_values: unknown) => ({
  kind: 'task.set' as const,
  group: 'extra' as const,
  id,
  base: 0,
  opId: newOpId(),
  at: CLOCK,
  value: { own_values },
});

const repeatPutOp = (id: string, own_values?: unknown) => ({
  kind: 'repeat.put' as const,
  id,
  opId: newOpId(),
  at: CLOCK,
  row: {
    title: '운동',
    rule: { freq: 'daily' as const },
    start_date: TODAY,
    ends: { kind: 'none' as const },
    ...(own_values !== undefined ? { own_values } : {}),
  },
});

const repeatSplitOp = (id: string, newId: string, base: number, own_values?: unknown) => ({
  kind: 'repeat.split' as const,
  id,
  newId,
  base,
  day: DAY2,
  opId: newOpId(),
  at: CLOCK,
  row: {
    title: '운동',
    rule: { freq: 'daily' as const },
    start_date: DAY2,
    ends: { kind: 'none' as const },
    ...(own_values !== undefined ? { own_values } : {}),
  },
});

test('1. Registry: same keys and limits for tasks, repeats, and occurrence overrides', () => {
  assert.deepEqual(Object.keys(EXTRA_KEYS), ['place', 'cost', 'supplies', 'duration']);
  for (const key of ['place', 'cost', 'supplies', 'duration'] as const) {
    assert.equal(EXTRA_KEYS[key].type, 'text');
    assert.equal(EXTRA_KEYS[key].min, 1);
    assert.equal(EXTRA_KEYS[key].max, TU_EXTRA_LIMIT);
    const maxVal = { [key]: '가'.repeat(EXTRA_KEYS[key].max) };
    const overVal = { [key]: '가'.repeat(EXTRA_KEYS[key].max + 1) };
    assert.equal(isExtraValues(maxVal), true);
    assert.equal(isRepeatOwnValues(maxVal), true);
    assert.equal(isOccurrenceOwnValues(maxVal), true);
    assert.equal(isExtraValues(overVal), false);
    assert.equal(isRepeatOwnValues(overVal), false);
    assert.equal(isOccurrenceOwnValues(overVal), false);
  }
  // Empty object is valid for all; null is valid for tasks & occurrence overrides, rejected for repeat non-null column
  assert.equal(isExtraValues({}), true);
  assert.equal(isRepeatOwnValues({}), true);
  assert.equal(isOccurrenceOwnValues({}), true);
  assert.equal(isExtraValues(null), true);
  assert.equal(isOccurrenceOwnValues(null), true);
  assert.equal(isRepeatOwnValues(null), false);
  // Goal is valid inside task own_values, rejected inside repeat/occurrence own_values (repeats use tu_repeats_v1.goal)
  assert.equal(isExtraValues({ place: '헬스장', goal: { target: 8, unit: '잔' } }), true);
  assert.equal(isRepeatOwnValues({ goal: { target: 8, unit: '잔' } }), false);
  assert.equal(isOccurrenceOwnValues({ goal: { target: 8, unit: '잔' } }), false);
});

test('2. Registry: adding a temporary key in one place (EXTRA_KEYS) makes it valid for both tasks and repeats', () => {
  const tempKey = '_temp_partner';
  const taskId = newTaskId();
  const repId = newRepeatId();
  const nextRepId = newRepeatId();

  // Before registering: rejected for both tasks and repeats
  assert.equal(isTuOp(taskExtraOp(taskId, { [tempKey]: '민수' })), false);
  assert.equal(isTuOp(repeatPutOp(repId, { [tempKey]: '민수' })), false);
  assert.equal(isTuOp(repeatSplitOp(repId, nextRepId, 1, { [tempKey]: '민수' })), false);

  const spec: ExtraFieldSpec = { label: '함께하는 사람', type: 'text', min: 1, max: 20, section: 'more' };
  (EXTRA_KEYS as Record<string, ExtraFieldSpec>)[tempKey] = spec;
  try {
    // After adding one line to EXTRA_KEYS: valid for task, repeat.put, repeat.split, occ.put, and resolver
    assert.equal(isTuOp(taskExtraOp(taskId, { [tempKey]: '민수' })), true);
    assert.equal(isTuOp(repeatPutOp(repId, { [tempKey]: '민수' })), true);
    assert.equal(isTuOp(repeatSplitOp(repId, nextRepId, 1, { [tempKey]: '민수' })), true);
    assert.equal(
      isTuOp({ kind: 'occ.put', id: repId, opId: newOpId(), at: CLOCK, base: 0, day: TODAY, value: { own_values: { [tempKey]: '영희' } } }),
      true,
    );
    // Custom limit (max: 20) enforced equally on both
    const tooLong = { [tempKey]: '가'.repeat(21) };
    assert.equal(isTuOp(taskExtraOp(taskId, tooLong)), false);
    assert.equal(isTuOp(repeatPutOp(repId, tooLong)), false);
    assert.equal(isTuOp(repeatSplitOp(repId, nextRepId, 1, tooLong)), false);
    // Resolver & nextExtra/nextExtraTexts automatically include the new key
    assert.deepEqual(
      resolveRepeatExtras({ own_values: { [tempKey]: '민수' } }, { ext: { own_values: { [tempKey]: '영희' } } }),
      { [tempKey]: '영희' },
    );
    assert.deepEqual(nextExtra(null, tempKey, '  민수  '), { [tempKey]: '민수' });
    assert.deepEqual(nextExtraTexts({}, tempKey, '  민수  '), { [tempKey]: '민수' });
  } finally {
    delete (EXTRA_KEYS as Record<string, ExtraFieldSpec>)[tempKey];
  }
  // After removal: rejected again
  assert.equal(isTuOp(taskExtraOp(taskId, { [tempKey]: '민수' })), false);
  assert.equal(isTuOp(repeatPutOp(repId, { [tempKey]: '민수' })), false);
});

test('3. Registry: invalid values are rejected the same way for tasks and repeats (wire + memory backend)', () => {
  const actor = 'invalid-extra-actor';
  const backend = new TuMemoryBackend([actor], () => CLOCK);
  const taskId = newTaskId();
  const repId = newRepeatId();
  const send = (ops: unknown[]) => backend.handle(actor, {
    kind: 'apply',
    batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, deviceId: 'dev-1', batchId: newBatchId(), commands: [{ cmdId: newCmdId(), ops }] },
  } as never);

  const seed = send([{ kind: 'task.put', id: taskId, opId: newOpId(), at: CLOCK, row: { title: '할 일', do_unit: 'day', do_date: TODAY, sort_key: 'A' } }]);
  assert.ok(isTuApplyResult(seed) && seed.ok && seed.value.results[0].result === 'applied');

  const badPayloads: unknown[] = [
    { unknown_key: '값' },
    { place: '' },
    { place: 'x'.repeat(TU_EXTRA_LIMIT + 1) },
    { cost: 1000 },
    { supplies: ['물병'] },
    { duration: null },
    { place: 'a\0b' },
    ['place'],
    '헬스장',
    123,
  ];
  for (const bad of badPayloads) {
    const tOp = taskExtraOp(taskId, bad);
    const rOp = repeatPutOp(repId, bad);
    assert.equal(isTuOp(tOp), false, 'task wire rejects ' + JSON.stringify(bad));
    assert.equal(isTuOp(rOp), false, 'repeat wire rejects ' + JSON.stringify(bad));
    const tRes = send([tOp]);
    const rRes = send([rOp]);
    assert.ok(isTuApplyResult(tRes) && tRes.ok && tRes.value.results[0].result === 'rejected' && tRes.value.results[0].reason === 'shape');
    assert.ok(isTuApplyResult(rRes) && rRes.ok && rRes.value.results[0].result === 'rejected' && rRes.value.results[0].reason === 'shape');
  }
});

test('4. Repeat: put/split round-trip of own_values, clearing, undo, and stale split conflict', async () => {
  await withFixture(async ({ store, backend, peerSend }) => {
    const tid = newTaskId();
    // (A) repeat.put with own_values round-trips through store and server
    await createFromLine(store, tid, {
      ...draftFromLine(store, tid, '헬스장 가기', PLACE, TODAY),
      own_values: { place: '강남 헬스장', cost: '월 8만원', supplies: '운동복', duration: '1시간' },
    });
    await store.flush();
    assert.equal(store.getHeld().length, 0);

    const rep = store.getRepeats()[0];
    assert.deepEqual(rep.own_values, { place: '강남 헬스장', cost: '월 8만원', supplies: '운동복', duration: '1시간' });
    const pulled = backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 500 });
    assert.ok(isTuPullResult(pulled) && pulled.ok);
    assert.deepEqual(pulled.value.rows.repeats?.[0].own_values, rep.own_values);

    // (B) repeat.split updates own_values forward and undo restores original series
    const splitOp = buildRepeatSplitOp(rep, DAY2, {
      ...getDraft(rep),
      start_date: DAY2,
      ends: remainingEnd(rep, DAY2),
      own_values: { place: '집 앞 공원', duration: '45분' },
    }, rep.seq);
    assert.equal(isTuOp(splitOp), true);
    await store.commitOps([splitOp]);
    await store.flush();
    assert.equal(store.getHeld().length, 0);

    const nextSeries = store.getRepeats().find(r => r.prev_repeat_id === rep.id)!;
    assert.deepEqual(nextSeries.own_values, { place: '집 앞 공원', duration: '45분' });

    // Undo split restores original series
    await store.undo({ firstOpId: splitOp.opId });
    await store.flush();
    assert.ok(store.getRepeats().find(r => r.id === nextSeries.id)?.deleted_at);
    assert.deepEqual(store.getRepeats().find(r => r.id === rep.id)?.own_values, {
      place: '강남 헬스장', cost: '월 8만원', supplies: '운동복', duration: '1시간',
    });

    // (C) Stale split gives 'exists' conflict and preserves server repeat
    const live = store.getRepeats().find(r => r.id === rep.id)!;
    const staleBase = live.seq;
    peerSend([{ id: live.id, opId: newOpId(), at: CLOCK + 1000, kind: 'repeat.stop', base: staleBase, day: DAY2 }]);

    const staleSplit = buildRepeatSplitOp(live, TODAY, {
      ...getDraft(live),
      start_date: TODAY,
      ends: remainingEnd(live, TODAY),
      own_values: { place: '충돌 장소' },
    }, staleBase);
    await store.commitOps([staleSplit]);
    await store.flush();
    assert.equal(store.getHeld().length, 1);
    assert.equal(store.getHeld()[0].reason, 'exists');
    assert.equal(store.getRepeats().find(r => r.id === live.id)?.stopped_on, DAY2);
    assert.deepEqual(store.getRepeats().find(r => r.id === live.id)?.own_values, {
      place: '강남 헬스장', cost: '월 8만원', supplies: '운동복', duration: '1시간',
    });
  });
});

test('5. Resolver & occurrence override: override wins over template in resolver, time grid duration, and detach', async () => {
  // Pure resolver tests
  const template = { own_values: { place: '헬스장', cost: '1만원', duration: '1시간' } };
  const overrideOcc = { ext: { own_values: { place: '한강 공원', duration: '45분' } } };
  assert.deepEqual(resolveRepeatExtras(template, undefined), { place: '헬스장', cost: '1만원', duration: '1시간' });
  assert.deepEqual(resolveRepeatExtras(template, overrideOcc), { place: '한강 공원', cost: '1만원', duration: '45분' });
  assert.deepEqual(resolveRepeatExtras({ own_values: {} }, overrideOcc), { place: '한강 공원', duration: '45분' });

  // Time grid duration uses resolver: override duration > template duration > legacy memo > unknown; time goal still wins
  assert.deepEqual(readRepeatDuration(null, null, template, undefined), { kind: 'duration', minutes: 60, raw: '1시간' });
  assert.deepEqual(readRepeatDuration(null, null, template, overrideOcc), { kind: 'duration', minutes: 45, raw: '45분' });
  assert.deepEqual(
    readRepeatDuration({ target: 30, unit: '분' }, null, template, overrideOcc),
    { kind: 'goal', minutes: 30, label: '목표 30분' },
  );
  assert.deepEqual(
    readRepeatDuration(null, '걸리는 시간: 20분', { own_values: {} }, undefined),
    { kind: 'duration', minutes: 20, raw: '20분' },
  );

  // Store/backend occ.put own_values override round-trip + detach carries resolved extras
  await withFixture(async ({ store }) => {
    const tid = newTaskId();
    await createFromLine(store, tid, {
      ...draftFromLine(store, tid, '달리기', PLACE, TODAY),
      own_values: { place: '헬스장', cost: '1만원', duration: '1시간' },
    });
    await store.flush();
    const rep = store.getRepeats()[0];

    // Write occurrence override (schema-level support)
    const occOp: TuOp = {
      kind: 'occ.put',
      id: rep.id,
      opId: newOpId(),
      at: CLOCK,
      base: 0,
      day: TODAY,
      value: { own_values: { place: '한강 공원', duration: '45분' } },
    };
    assert.equal(isTuOp(occOp), true);
    await store.commitOps([occOp]);
    await store.flush();
    const occ = occurrenceOf(store, rep.id, TODAY)!;
    assert.deepEqual(occ.ext.own_values, { place: '한강 공원', duration: '45분' });
    assert.equal('own_values' in occ, false, 'override lives in ext.own_values, not top-level column');
    assert.deepEqual(resolveRepeatExtras(rep, occ), { place: '한강 공원', cost: '1만원', duration: '45분' });

    // Detaching that occurrence copies resolved extras (override wins) to the detached normal task
    const dOps = detachOps(store, rep, TODAY, { do_unit: 'day', do_date: DAY2, do_time: '19:00' }, occ);
    await store.commitOps(dOps);
    await store.flush();
    const detachedId = occurrenceOf(store, rep.id, TODAY)!.detached_task_id!;
    assert.deepEqual(readExtraTexts(store.getTask(detachedId)!.own_values), {
      place: '한강 공원', cost: '1만원', duration: '45분',
    });

    // Normal tasks remain completely unchanged
    const normalId = newTaskId();
    await store.putTask(normalId, { title: '일반 할 일', sort_key: 'Z', do_unit: 'day', do_date: TODAY });
    await store.commitOps([{
      kind: 'task.set', group: 'extra', id: normalId, opId: newOpId(), at: CLOCK, base: store.getTask(normalId)!.seq,
      value: { own_values: { place: '사무실', goal: { target: 5, unit: '회' } } },
    }]);
    await store.flush();
    assert.deepEqual(readExtra(store.getTask(normalId)!.own_values), { place: '사무실', goal: { target: 5, unit: '회' } });
    // Converting normal task to repeat keeps extras & goal
    const convertedDraft = draftFromLine(store, normalId, '일반 할 일', PLACE, TODAY);
    assert.deepEqual(convertedDraft.own_values, { place: '사무실' });
    assert.deepEqual(convertedDraft.goal, { target: 5, unit: '회' });
    await splitSeries(store, rep, DAY2, { ...getDraft(rep), start_date: DAY2, ends: remainingEnd(rep, DAY2) });
    await store.flush();
    assert.deepEqual(store.getRepeats().find(r => r.prev_repeat_id === rep.id)?.own_values, rep.own_values);
  });
});

function extractFunctions(sql: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = /create\s+(?:or\s+replace\s+)?function\s+flowme_private\.([a-z0-9_]+)\s*\([^)]*\)\s*returns[\s\S]*?\bas\s+(\$[a-z_]*\$)([\s\S]*?)\2\s*;/gi;
  for (const m of sql.matchAll(re)) {
    out.set(m[1], m[3]);
  }
  return out;
}

const md5 = (src: string) => createHash('md5').update(src.replace(/\r/g, ''), 'utf8').digest('hex');

test('6. SQL migration, rollback, and verification files: exact BASE_CHANGED md5s, shared registry parity, and revokes', () => {
  const root = path.resolve(__dirname, '../../../..');
  const prevSql = fs.readFileSync(path.join(root, 'supabase/migrations/20261124140000_flowme_tu_progress_v1.sql'), 'utf8');
  const migSql = fs.readFileSync(path.join(root, 'supabase/migrations/20261126160000_flowme_tu_repeat_extras_v1.sql'), 'utf8');
  const rbSql = fs.readFileSync(path.join(root, 'supabase/rollback/20261126160000_flowme_tu_repeat_extras_v1.sql'), 'utf8');
  const verSql = fs.readFileSync(path.join(root, 'supabase/operator/20261126160000_flowme_tu_repeat_extras_v1_verify.sql'), 'utf8');

  const prevFns = extractFunctions(prevSql);
  const migFns = extractFunctions(migSql);
  const rbFns = extractFunctions(rbSql);

  const replaced = [
    'tu_value_internal_v1',
    'tu_dispatch_stage3',
    'tu_repeat_valid_stage3',
    'tu_write_stage3',
    'tu_backup_document_v1',
    'tu_flow_publish_v1',
    'tu_page_internal_v1',
    'tu_migration_rows_v1',
    'tu_flow_read_v1',
  ];

  // Verify SQL registry keys & limits match EXTRA_KEYS
  const ownFn = migFns.get('tu_own_values_valid_v1')!;
  assert.ok(ownFn, 'tu_own_values_valid_v1 defined');
  const sqlKeys = [...ownFn.matchAll(/\('([a-z_]+)',\s*'text',\s*(\d+),\s*(\d+)\)/g)].map(m => [m[1], Number(m[2]), Number(m[3])]);
  assert.deepEqual(
    sqlKeys,
    Object.entries(EXTRA_KEYS).map(([k, s]) => [k, s.min, s.max]),
    'SQL tu_own_values_valid_v1 registry matches TS EXTRA_KEYS exactly',
  );

  // Verify revokes & idempotent alter
  assert.match(migSql, /alter table flowme_private\.tu_repeats_v1\s+add column if not exists own_values jsonb not null default '\{\}'::jsonb/i);
  assert.match(migSql, /revoke all on function flowme_private\.tu_own_values_valid_v1\(jsonb, boolean\) from public, anon, authenticated, service_role;/i);
  assert.match(migSql, /revoke all on function flowme_private\.tu_quiet_repeat_extras_v1\(jsonb\) from public, anon, authenticated, service_role;/i);

  // Verify every replaced function's old, new, and rollback md5 is present in BASE_CHANGED guards and verify SQL
  const summary: Record<string, { old: string; next: string; rb: string }> = {};
  for (const name of replaced) {
    assert.ok(prevFns.has(name), 'missing in 20261124140000: ' + name);
    assert.ok(migFns.has(name), 'missing in 20261126160000: ' + name);
    assert.ok(rbFns.has(name), 'missing in rollback: ' + name);
    const oldHash = md5(prevFns.get(name)!);
    const newHash = md5(migFns.get(name)!);
    const rbHash = md5(rbFns.get(name)!);
    summary[name] = { old: oldHash, next: newHash, rb: rbHash };
    assert.ok(prevSql.includes(oldHash), `20261124140000 self-check for ${name}: ${oldHash}`);
    assert.notEqual(oldHash, newHash, `migration actually changes ${name}`);
  }

  const missing: string[] = [];
  for (const name of replaced) {
    const { old: oldHash, next: newHash, rb: rbHash } = summary[name];
    const expectedSet = [...new Set([oldHash, newHash, rbHash])];
    for (const h of expectedSet) {
      if (!migSql.includes(h)) missing.push(`mig:${name}:${h}`);
      if (!rbSql.includes(h)) missing.push(`rb:${name}:${h}`);
    }
    if (!verSql.includes(oldHash) || !verSql.includes(newHash)) missing.push(`ver:${name}`);
  }
  assert.deepEqual(missing, [], 'MD5_SUMMARY=' + JSON.stringify(summary));
});
