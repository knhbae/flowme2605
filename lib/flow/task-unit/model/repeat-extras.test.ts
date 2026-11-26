import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createProgramPrivateSpace } from '../../integrated-poc/program-data';
import { textWorkspaceModel as M } from '../../integrated-poc/text-workspace';
import { isGoal } from './goal';
import { newBatchId, newCmdId, newDeviceId, newOpId, newRepeatId, newTaskId } from './ids';
import type { TuOp } from './ops';
import {
  EXTRA_KEYS, isExtraValues, isOccurrenceOwnValues, isRepeatOwnValues, nextExtra, nextExtraTexts,
  readExtra, readExtraTexts, REPEAT_EXTRAS_WRITE, resolveRepeatExtras, TU_EXTRA_LIMIT, type ExtraFieldSpec,
  type TuExtraValues,
} from './task-extra';
import type { TuJson } from './types';
import { isTuApplyResult, isTuOp, isTuPullResult, type TuRequest } from './wire';
import { createFromLine, detachOps, draftFromLine, getDraft, occurrenceOf, remainingEnd, setOccurrence, splitSeries } from '../repeat/commands';
import { buildOccurrenceEditOp, buildPromoteSplitOp, buildRepeatSplitOp } from '../repeat/edit-model';
import { readRepeatDuration } from '../compute/time-grid';
import { migrationRows } from '../migration/materialize';
import { planMigration } from '../migration';
import { previewSource, type MigrationSource } from '../migration/session';
import { isBackupDocument } from '../server/backup-format';
import { memoryBackupV2 } from '../server/backup-memory';
import { TuMemoryBackend } from '../server/memory-backend';
import { MemoryMigration } from '../server/migration-memory';
import { runMigration } from '../server/migration-service';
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
    database: ReturnType<typeof memoryDatabase>;
  }) => Promise<void>,
  opts: { repeatExtrasWrite?: boolean } = {},
) {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const requests: TuRequest[] = [];
  const storage = new Map<string, string>();
  const database = memoryDatabase({ durable: true });
  const peer = newDeviceId();
  const store = await createTuStore({
    owner: OWNER,
    database,
    autoSync: false,
    tabs: {},
    now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    repeatExtrasWrite: opts.repeatExtrasWrite,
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
    await work({ store, backend, requests, peerSend, database });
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

test('4. Repeat (writeExtras=true): put/split round-trip of own_values, clearing, undo, and stale split conflict', async () => {
  await withFixture(async ({ store, backend, peerSend }) => {
    const tid = newTaskId();
    // (A) repeat.put with own_values round-trips through store and server
    await createFromLine(store, tid, {
      ...draftFromLine(store, tid, '헬스장 가기', PLACE, TODAY, true),
      own_values: { place: '강남 헬스장', cost: '월 8만원', supplies: '운동복', duration: '1시간' },
    }, undefined, true);
    await store.flush();
    assert.equal(store.getHeld().length, 0);

    const rep = store.getRepeats()[0];
    assert.deepEqual(rep.own_values, { place: '강남 헬스장', cost: '월 8만원', supplies: '운동복', duration: '1시간' });
    const pulled = backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 500 });
    assert.ok(isTuPullResult(pulled) && pulled.ok);
    assert.deepEqual(pulled.value.rows.repeats?.[0].own_values, rep.own_values);

    // (B) repeat.split updates own_values forward and undo restores original series
    const splitOp = buildRepeatSplitOp(rep, DAY2, {
      ...getDraft(rep, true),
      start_date: DAY2,
      ends: remainingEnd(rep, DAY2),
      own_values: { place: '집 앞 공원', duration: '45분' },
    }, rep.seq, true);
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
      ...getDraft(live, true),
      start_date: TODAY,
      ends: remainingEnd(live, TODAY),
      own_values: { place: '충돌 장소' },
    }, staleBase, true);
    await store.commitOps([staleSplit]);
    await store.flush();
    assert.equal(store.getHeld().length, 1);
    assert.equal(store.getHeld()[0].reason, 'exists');
    assert.equal(store.getRepeats().find(r => r.id === live.id)?.stopped_on, DAY2);
    assert.deepEqual(store.getRepeats().find(r => r.id === live.id)?.own_values, {
      place: '강남 헬스장', cost: '월 8만원', supplies: '운동복', duration: '1시간',
    });
  }, { repeatExtrasWrite: true });
});

test('5. Resolver & occurrence override (writeExtras=true): override wins over template in resolver, time grid duration, and detach', async () => {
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
      ...draftFromLine(store, tid, '달리기', PLACE, TODAY, true),
      own_values: { place: '헬스장', cost: '1만원', duration: '1시간' },
    }, undefined, true);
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
    const dOps = detachOps(store, rep, TODAY, { do_unit: 'day', do_date: DAY2, do_time: '19:00' }, occ, true);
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
    // Converting normal task to repeat keeps extras & goal when writeExtras=true
    const convertedDraft = draftFromLine(store, normalId, '일반 할 일', PLACE, TODAY, true);
    assert.deepEqual(convertedDraft.own_values, { place: '사무실' });
    assert.deepEqual(convertedDraft.goal, { target: 5, unit: '회' });
    await splitSeries(store, rep, DAY2, { ...getDraft(rep, true), start_date: DAY2, ends: remainingEnd(rep, DAY2) }, true);
    await store.flush();
    assert.deepEqual(store.getRepeats().find(r => r.prev_repeat_id === rep.id)?.own_values, rep.own_values);
  }, { repeatExtrasWrite: true });
});

function extractFunctionsWithRanges(sql: string): Map<string, { body: string; startLine: number; endLine: number }> {
  const out = new Map<string, { body: string; startLine: number; endLine: number }>();
  const re = /create\s+(?:or\s+replace\s+)?function\s+flowme_private\.([a-z0-9_]+)\s*\([^)]*\)\s*returns[\s\S]*?\bas\s+(\$[a-z_]*\$)([\s\S]*?)\2\s*;/gi;
  for (const m of sql.matchAll(re)) {
    const startLine = sql.slice(0, m.index!).split('\n').length;
    const endLine = sql.slice(0, m.index! + m[0].length).split('\n').length;
    out.set(m[1], { body: m[3], startLine, endLine });
  }
  return out;
}

const md5 = (src: string) => createHash('md5').update(src.replace(/\r/g, ''), 'utf8').digest('hex');

test('6. SQL migration, rollback, and verification files: exact production rollback bodies, BASE_CHANGED md5s, registry parity, and revokes', () => {
  const root = path.resolve(__dirname, '../../../..');
  const migDir = path.join(root, 'supabase/migrations');
  const migSql = fs.readFileSync(path.join(migDir, '20261126160000_flowme_tu_repeat_extras_v1.sql'), 'utf8');
  const rbSql = fs.readFileSync(path.join(root, 'supabase/rollback/20261126160000_flowme_tu_repeat_extras_v1.sql'), 'utf8');
  const verSql = fs.readFileSync(path.join(root, 'supabase/operator/20261126160000_flowme_tu_repeat_extras_v1_verify.sql'), 'utf8');
  const restoreSql = fs.readFileSync(path.join(root, 'supabase/operator/tu-backup-restore.sql'), 'utf8');

  // Scan ALL pre-20261126160000 migrations in chronological order to find the exact production definition for each function
  const priorFiles = fs.readdirSync(migDir).filter(f => f.endsWith('.sql') && f < '20261126160000').sort();
  const prodLatest = new Map<string, { file: string; startLine: number; endLine: number; body: string; hash: string }>();
  for (const file of priorFiles) {
    const content = fs.readFileSync(path.join(migDir, file), 'utf8');
    for (const [name, info] of extractFunctionsWithRanges(content)) {
      prodLatest.set(name, { file, ...info, hash: md5(info.body) });
    }
  }

  const migFns = extractFunctionsWithRanges(migSql);
  const rbFns = extractFunctionsWithRanges(rbSql);

  const replaced = [
    'tu_goal_valid_v1',
    'tu_value_internal_v1',
    'tu_dispatch_stage3',
    'tu_repeat_valid_stage3',
    'tu_write_stage3',
    'tu_backup_document_v1',
    'tu_flow_publish_v1',
    'tu_page_internal_v1',
    'tu_migration_rows_v1',
    'tu_flow_read_v1',
    'tu_migration_fill_v1',
  ];

  // Confirm Codex QA report production MD5 targets for the 9 functions from 20261124140000
  const codexProdMd5: Record<string, string> = {
    tu_value_internal_v1: '982f974ea195e1c25e50c1b8a69f5b44',
    tu_dispatch_stage3: 'b78f947f53664d7c034601702c9ff7ff',
    tu_repeat_valid_stage3: '5d463276ef67768c51de5f43564d0bd8',
    tu_write_stage3: '4d0b20b51a33b6ef37cab80fd62402bf',
    tu_backup_document_v1: '39003259cba544674366f5e08a8c9cdc',
    tu_flow_publish_v1: '39a7de22c157a08df4b7d6f80236127a',
    tu_page_internal_v1: '5ebcfc7e60108255a9c581061471f065',
    tu_migration_rows_v1: 'fb1b697b3fed65e9bc11282152383752',
    tu_flow_read_v1: '3e5758a6a3223ecae34071675f2c25aa',
  };

  // Verify SQL registry keys & limits match EXTRA_KEYS
  const ownFn = migFns.get('tu_own_values_valid_v1')?.body;
  assert.ok(ownFn, 'tu_own_values_valid_v1 defined');
  const sqlKeys = [...ownFn.matchAll(/\('([a-z_]+)',\s*'text',\s*(\d+),\s*(\d+)\)/g)].map(m => [m[1], Number(m[2]), Number(m[3])]);
  assert.deepEqual(
    sqlKeys,
    Object.entries(EXTRA_KEYS).map(([k, s]) => [k, s.min, s.max]),
    'SQL tu_own_values_valid_v1 registry matches TS EXTRA_KEYS exactly',
  );

  // Verify revokes, idempotent alter with self-contained CHECK, BEFORE INSERT default trigger,
  // rollback keeps column & data (no DROP COLUMN), and tu_migration_fill_v1 coalesce
  assert.match(
    migSql,
    /alter table flowme_private\.tu_repeats_v1\s+add column if not exists own_values jsonb not null default '\{\}'::jsonb\s+check \(pg_catalog\.jsonb_typeof\(own_values\) = 'object'\);/i,
  );
  assert.match(migSql, /create or replace trigger tu_repeats_own_values_default_v1\s+before insert on flowme_private\.tu_repeats_v1/i);
  assert.match(migSql, /revoke all on function flowme_private\.tu_repeats_own_values_default_v1\(\) from public, anon, authenticated, service_role;/i);
  assert.match(migSql, /revoke all on function flowme_private\.tu_own_values_valid_v1\(jsonb, boolean\) from public, anon, authenticated, service_role;/i);
  assert.match(migSql, /revoke all on function flowme_private\.tu_quiet_repeat_extras_v1\(jsonb\) from public, anon, authenticated, service_role;/i);
  assert.match(migSql, /revoke all on function flowme_private\.tu_migration_fill_v1\(jsonb,jsonb,bigint\) from public, anon, authenticated, service_role;/i);
  assert.match(migSql, /revoke all on function flowme_private\.tu_goal_valid_v1\(jsonb\) from public, anon, authenticated, service_role;/i);
  // r3 P1: rollback NEVER drops own_values column or deletes user data; drops only the two new helper functions
  assert.doesNotMatch(rbSql, /\bdrop\s+column\b/i, 'r3: rollback must never drop own_values column');
  assert.doesNotMatch(rbSql, /\bdrop\s+trigger\b/i, 'r3: rollback keeps tu_repeats_own_values_default_v1 trigger');
  assert.doesNotMatch(rbSql, /drop\s+function[^;]*tu_repeats_own_values_default_v1/i, 'r3: rollback keeps default trigger function');
  const rbDrops = [...rbSql.matchAll(/drop\s+function\s+if\s+exists\s+flowme_private\.([a-z0-9_]+)\s*\([^)]*\)\s*;/gi)].map(m => m[1]);
  assert.deepEqual(rbDrops, ['tu_own_values_valid_v1', 'tu_quiet_repeat_extras_v1']);
  assert.match(rbSql, /survive rollback and re-apply/i);
  assert.match(rbSql, /backup\/restore is NOT needed/i);
  assert.match(verSql, /tu_repeats_own_values_default_v1/);
  assert.match(restoreSql, /"tu_repeats_v1":\["goal","own_values"\]/);
  assert.match(restoreSql, /tu_quiet_repeat_extras_v1\(jsonb\)/);
  assert.match(migFns.get('tu_migration_fill_v1')!.body, /'own_values',coalesce\(nullif\(src\.item->'own_values','null'::jsonb\),'\ \{\}'::jsonb\)|'own_values',coalesce\(nullif\(src\.item->'own_values','null'::jsonb\),'\{\}'::jsonb\)/);
  assert.match(migFns.get('tu_goal_valid_v1')!.body, /\\u00A0/);

  // Verify EVERY replaced function's rollback body matches the exact production body byte-for-byte (CR stripped)
  const summary: Record<string, { file: string; lines: string; prod: string; next: string; rb: string }> = {};
  for (const name of replaced) {
    const prod = prodLatest.get(name);
    assert.ok(prod, 'missing production definition before 20261126160000: ' + name);
    assert.ok(migFns.has(name), 'missing in 20261126160000: ' + name);
    assert.ok(rbFns.has(name), 'missing in rollback: ' + name);
    const oldHash = prod.hash;
    const newHash = md5(migFns.get(name)!.body);
    const rbHash = md5(rbFns.get(name)!.body);
    summary[name] = { file: prod.file, lines: `L${prod.startLine}-L${prod.endLine}`, prod: oldHash, next: newHash, rb: rbHash };
    if (codexProdMd5[name]) assert.equal(oldHash, codexProdMd5[name], `production md5 mismatch vs Codex for ${name}`);
    assert.equal(rbHash, oldHash, `P1-2: rollback body must match exact production body for ${name}`);
    assert.notEqual(oldHash, newHash, `migration actually changes ${name}`);
  }

  const missing: string[] = [];
  for (const name of replaced) {
    const { prod: oldHash, next: newHash } = summary[name];
    for (const h of [oldHash, newHash]) {
      if (!migSql.includes(h)) missing.push(`mig:${name}:${h}`);
      if (!rbSql.includes(h)) missing.push(`rb:${name}:${h}`);
    }
    if (!verSql.includes(oldHash) || !verSql.includes(newHash)) missing.push(`ver:${name}`);
  }
  assert.deepEqual(missing, [], 'MD5_SUMMARY=' + JSON.stringify(summary));
});

test('7. r2 P1-1 + r5 P1: migrating a legacy account with repeats omits own_values when gate is false, emits {} when enabled, and passes pull + backup validation', async () => {
  const space = createProgramPrivateSpace();
  const doc = {
    id: 'mig-rep-doc',
    title: '반복 이전',
    folder: '미분류',
    folderId: 'folder-unfiled',
    lines: [
      { id: 'l-0', text: '[2099-05-13]' },
      { id: 'l-1', text: '- [ ] 매일 스트레칭 @매일' },
    ],
  };
  space.text.documents.push(doc);
  for (const item of M.parseDocument(doc, space.text).items) {
    space.text.itemScopes[item.id] = 'folder-unfiled';
    if (item.isCanonical) space.text.taskScopes[item.id] = 'folder-unfiled';
  }
  const planned = planMigration({ space }, {}, 1);
  assert.equal(planned.status, 'preview');
  assert.equal(planned.plan.repeats.length, 1);

  // Step B (default REPEAT_EXTRAS_WRITE=true): materialize.ts emits own_values: {} and passes pull validation
  assert.equal(REPEAT_EXTRAS_WRITE, true);
  const materialized = migrationRows(planned.plan, 0, '2026-11-26T00:00:00.000Z');
  assert.equal(materialized.rows.repeats?.length, 1);
  assert.deepEqual(materialized.rows.repeats?.[0].own_values, {}, 'Step B migration emits own_values: {}');
  assert.equal(isTuPullResult({
    ok: true,
    value: { state: 'moved', epoch: 1, seq: materialized.seq, next: materialized.seq, done: true, purgeFloor: 0, rows: materialized.rows, conflicts: [] },
  }), true);

  // Step A fallback (writeExtras=false): materialize.ts omits own_values key and passes pull validation
  const materializedStepA = migrationRows(planned.plan, 0, '2026-11-26T00:00:00.000Z', false);
  assert.equal(Object.hasOwn(materializedStepA.rows.repeats![0], 'own_values'), false, 'Step A migration omits own_values key');
  assert.equal(isTuPullResult({
    ok: true,
    value: { state: 'moved', epoch: 1, seq: materializedStepA.seq, next: materializedStepA.seq, done: true, purgeFloor: 0, rows: materializedStepA.rows, conflicts: [] },
  }), true);

  // End-to-end runMigration + memoryBackupV2 succeeds with repeats and emits own_values: {} in Step B
  const migOwner = '00000000-0000-4000-8000-000000000099';
  const db = new TuMemoryBackend([], () => CLOCK);
  const mem = new MemoryMigration(db, new Map([[migOwner, { revision: 2, account: { space } }]]), () => CLOCK);
  const baseRepo = mem.repo(migOwner);
  let committedRepeatRow: Record<string, unknown> | undefined;
  const spyingRepo = {
    ...baseRepo,
    commit: async (input: Parameters<typeof baseRepo.commit>[0]) => {
      committedRepeatRow = (input.rows.repeats as Record<string, unknown>[])[0];
      return baseRepo.commit(input);
    },
  };
  const srcRes = await spyingRepo.read('source');
  assert.ok(srcRes.ok);
  const src = srcRes.value as MigrationSource;
  const prev = previewSource(src, {}, []);
  assert.equal(prev.status, 'preview');
  const commit = await runMigration({
    kind: 'commit',
    id: randomUUID(),
    expectedRevision: 2,
    sourceToken: src.sourceToken,
    previewDigest: prev.previewDigest,
    answers: {},
    deviceLines: [],
  }, spyingRepo);
  assert.equal(commit.ok, true);
  assert.ok(committedRepeatRow, 'migration commit included repeat row');
  assert.deepEqual(committedRepeatRow!.own_values, {}, 'migration commit payload emits own_values: {} when gate is true');
  assert.deepEqual(db.flowSnapshot(migOwner).repeats[0].own_values, {});
  assert.equal(isBackupDocument(memoryBackupV2(migOwner, mem, CLOCK), migOwner), true);
});

test('8. r2 P1-3: stale occ.put with own_values does not overwrite newer peer occurrence own_values', () => {
  const actor = 'occ-conflict-actor';
  const backend = new TuMemoryBackend([actor], () => CLOCK);
  const repId = newRepeatId();
  const devA = newDeviceId();
  const devB = newDeviceId();
  const send = (deviceId: string, ops: TuOp[]) => {
    const res = backend.handle(actor, {
      kind: 'apply',
      batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, deviceId, batchId: newBatchId(), commands: [{ cmdId: newCmdId(), ops }] },
    });
    assert.ok(isTuApplyResult(res) && res.ok);
    return res.value;
  };

  send(devA, [{
    kind: 'repeat.put', id: repId, opId: newOpId(), at: CLOCK,
    row: { title: '운동', rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' } },
  }]);
  // Seed occurrence at initial seq (mirrors Codex repro where occurrence exists with recVer = 0)
  const seeded = send(devA, [{
    kind: 'occ.put', id: repId, opId: newOpId(), at: CLOCK + 1000, base: 0, day: TODAY,
    value: { memo: '초기 메모' },
  }]);
  assert.equal(seeded.results[0].result, 'applied');
  const baseSeq = seeded.seq;
  assert.equal(backend.flowSnapshot(actor).occurrences[0].ext.recVer, 0);

  // Device B writes ONLY own_values -> seq advances, recVer stays 0
  const peerWrite = send(devB, [{
    kind: 'occ.put', id: repId, opId: newOpId(), at: CLOCK + 5000, base: baseSeq, day: TODAY,
    value: { own_values: { place: 'QA newer peer' } },
  }]);
  assert.equal(peerWrite.results[0].result, 'applied');
  assert.equal(backend.flowSnapshot(actor).occurrences[0].ext.recVer, 0);
  assert.deepEqual(backend.flowSnapshot(actor).occurrences[0].ext.own_values, { place: 'QA newer peer' });

  // Device A sends stale base=baseSeq with 1s earlier timestamp -> MUST NOT overwrite B's newer value
  const staleWrite = send(devA, [{
    kind: 'occ.put', id: repId, opId: newOpId(), at: CLOCK + 4000, base: baseSeq, day: TODAY,
    value: { own_values: { place: 'QA older primary' } },
  }]);
  assert.equal(staleWrite.results[0].result, 'rejected');
  assert.equal(staleWrite.results[0].reason, 'exists');
  assert.deepEqual(backend.flowSnapshot(actor).occurrences[0].ext.own_values, { place: 'QA newer peer' });

  // Unrelated record write (status:'done') from Device A at baseSeq still succeeds without false conflict, preserving B's own_values
  const recordWrite = send(devA, [{
    kind: 'occ.put', id: repId, opId: newOpId(), at: CLOCK + 4000, base: baseSeq, day: TODAY,
    value: { status: 'done', percent: 100 },
  }]);
  assert.equal(recordWrite.results[0].result, 'applied');
  assert.equal(backend.flowSnapshot(actor).occurrences[0].status, 'done');
  assert.deepEqual(backend.flowSnapshot(actor).occurrences[0].ext.own_values, { place: 'QA newer peer' });
});

test('9. r2 P1-4, P1-6, P2-2: backups accept repeat own_values, legacy repeat.split inherits own_values, and NBSP goal.unit rejected', () => {
  const actor = '00000000-0000-4000-8000-000000000077';
  const db = new TuMemoryBackend([actor], () => CLOCK);
  const repId = newRepeatId();
  const splitLegacyId = newRepeatId();
  const splitClearId = newRepeatId();
  const dev = newDeviceId();
  const send = (ops: TuOp[]) => {
    const res = db.handle(actor, {
      kind: 'apply',
      batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, deviceId: dev, batchId: newBatchId(), commands: [{ cmdId: newCmdId(), ops }] },
    });
    assert.ok(isTuApplyResult(res) && res.ok);
    return res.value;
  };

  send([{
    kind: 'repeat.put', id: repId, opId: newOpId(), at: CLOCK,
    row: { title: '헬스', rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' }, own_values: { place: '강남', cost: '8만원' } },
  }]);

  // P1-4: backup document passes with non-empty own_values and without own_values
  const backup = memoryBackupV2(actor, new MemoryMigration(db, new Map()), CLOCK);
  assert.equal(isBackupDocument(backup, actor), true);
  assert.deepEqual(backup.tables.tu_repeats_v1[0].own_values, { place: '강남', cost: '8만원' });
  const quieted = structuredClone(backup);
  delete quieted.tables.tu_repeats_v1[0].own_values;
  assert.equal(isBackupDocument(quieted, actor), true);

  // P1-6: legacy repeat.split omitting own_values inherits old.own_values on the new active repeat
  const baseSeq = db.flowSnapshot(actor).repeats[0].seq;
  const legacySplit = send([{
    kind: 'repeat.split', id: repId, newId: splitLegacyId, base: baseSeq, day: DAY2, opId: newOpId(), at: CLOCK + 1000,
    row: { title: '헬스 (구버전 수정)', rule: { freq: 'daily' }, start_date: DAY2, ends: { kind: 'none' } },
  }]);
  assert.equal(legacySplit.results[0].result, 'applied');
  const inherited = db.flowSnapshot(actor).repeats.find(r => r.id === splitLegacyId)!;
  assert.deepEqual(inherited.own_values, { place: '강남', cost: '8만원' });

  // Explicit own_values: {} on repeat.split clears extras forward
  const clearSplit = send([{
    kind: 'repeat.split', id: splitLegacyId, newId: splitClearId, base: inherited.seq, day: DAY2, opId: newOpId(), at: CLOCK + 2000,
    row: { title: '헬스 (비움)', rule: { freq: 'daily' }, start_date: DAY2, ends: { kind: 'none' }, own_values: {} },
  }]);
  assert.equal(clearSplit.results[0].result, 'applied');
  assert.deepEqual(db.flowSnapshot(actor).repeats.find(r => r.id === splitClearId)?.own_values, {});

  // P2-2: 251 emojis accepted (500 code points, matches SQL char_length) & leading/trailing NBSP goal.unit rejected
  assert.equal(isExtraValues({ place: '🏃'.repeat(251) }), true);
  assert.equal(isExtraValues({ place: '🏃'.repeat(501) }), false);
  assert.equal(isGoal({ target: 8, unit: '\u00A0잔' }), false);
  assert.equal(isGoal({ target: 8, unit: '잔\u00A0' }), false);
  assert.equal(isGoal({ target: 8, unit: '\u3000잔' }), false);
});

test('10. Step B + r4 P1: TuExtraValues fits TuJson, REPEAT_EXTRAS_WRITE=true enables repeat own_values writes by default, and writeExtras=false still blocks them while keeping read-compat', async () => {
  // Step B default constant is true
  assert.equal(REPEAT_EXTRAS_WRITE, true);

  // TuExtraValues fits TuJson directly (no undefined values in index signature or built objects)
  const built: TuExtraValues | null = nextExtra({ place: undefined, cost: '1만원' }, 'duration', '30분');
  const asJson: TuJson = built;
  assert.deepEqual(asJson, { cost: '1만원', duration: '30분' });
  assert.ok(built && Object.values(built).every(v => v !== undefined));
  assert.equal(Object.hasOwn(built, 'place'), false);

  // (A) Default Step B (REPEAT_EXTRAS_WRITE=true): commands emit own_values cleanly
  await withFixture(async ({ store, requests, peerSend }) => {
    const normalId = newTaskId();
    await store.putTask(normalId, { title: '일반 할 일', sort_key: 'A', do_unit: 'day', do_date: TODAY });
    await store.commitOps([{
      kind: 'task.set', group: 'extra', id: normalId, opId: newOpId(), at: CLOCK, base: store.getTask(normalId)!.seq,
      value: { own_values: { place: '사무실', goal: { target: 5, unit: '회' } } },
    }]);
    await store.flush();
    const convDraft = draftFromLine(store, normalId, '일반 할 일', PLACE, TODAY);
    assert.deepEqual(convDraft.own_values, { place: '사무실' }, 'draftFromLine carries own_values when REPEAT_EXTRAS_WRITE=true');
    assert.deepEqual(convDraft.goal, { target: 5, unit: '회' });

    requests.length = 0;
    await createFromLine(store, normalId, convDraft);
    await store.flush();
    const putOps = requests
      .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
      .flatMap(r => r.batch.commands.flatMap(c => c.ops))
      .filter((op): op is Extract<TuOp, { kind: 'repeat.put' }> => op.kind === 'repeat.put');
    assert.equal(putOps.length, 1);
    assert.deepEqual(putOps[0].row.own_values, { place: '사무실' }, 'createFromLine sends own_values when REPEAT_EXTRAS_WRITE=true');

    const peerRepId = newRepeatId();
    peerSend([{
      kind: 'repeat.put', id: peerRepId, opId: newOpId(), at: CLOCK + 100,
      row: { title: '읽기 호환 반복', rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' }, own_values: { place: '강남', duration: '45분' } },
    }]);
    peerSend([{
      kind: 'occ.put', id: peerRepId, opId: newOpId(), at: CLOCK + 200, base: 0, day: TODAY,
      value: { title_snapshot: '오늘만 수정', own_values: { place: '한강' } },
    }]);
    await store.flush();
    const pulledRep = store.getRepeats().find(r => r.id === peerRepId)!;
    const pulledOcc = occurrenceOf(store, peerRepId, TODAY)!;
    assert.deepEqual(getDraft(pulledRep).own_values, { place: '강남', duration: '45분' });
    const splitOp = buildRepeatSplitOp(pulledRep, DAY2, {
      ...getDraft(pulledRep), start_date: DAY2, ends: remainingEnd(pulledRep, DAY2), own_values: { place: '성수' },
    });
    assert.deepEqual(splitOp.row.own_values, { place: '성수' });
    const promoteOp = buildPromoteSplitOp(pulledRep, TODAY, pulledOcc, { includeMemo: false })!;
    assert.deepEqual(promoteOp.row.own_values, { place: '강남', duration: '45분' });
    const occEdit = buildOccurrenceEditOp(pulledRep, TODAY, { memo: '메모', own_values: { place: '성수' } }, pulledOcc);
    assert.deepEqual(occEdit.value.own_values, { place: '성수' });
    const dOps = detachOps(store, pulledRep, TODAY, { do_unit: 'day', do_date: DAY2, do_time: '09:00' }, pulledOcc);
    const extraOp = dOps.find((o): o is Extract<TuOp, { kind: 'task.set'; group: 'extra' }> => o.kind === 'task.set' && o.group === 'extra');
    assert.deepEqual(extraOp?.value.own_values, { place: '한강', duration: '45분' });
  });

  // (B) Explicit writeExtras=false (Step A safety): blocks all repeat own_values writes while keeping read-compat
  await withFixture(async ({ store, requests, peerSend }) => {
    const normalId = newTaskId();
    await store.putTask(normalId, { title: '일반 할 일', sort_key: 'A', do_unit: 'day', do_date: TODAY });
    await store.commitOps([{
      kind: 'task.set', group: 'extra', id: normalId, opId: newOpId(), at: CLOCK, base: store.getTask(normalId)!.seq,
      value: { own_values: { place: '사무실', goal: { target: 5, unit: '회' } } },
    }]);
    await store.flush();
    const convDraft = draftFromLine(store, normalId, '일반 할 일', PLACE, TODAY, false);
    assert.equal('own_values' in convDraft, false, 'draftFromLine omits own_values when writeExtras=false');
    assert.deepEqual(convDraft.goal, { target: 5, unit: '회' });

    requests.length = 0;
    await createFromLine(store, normalId, { ...convDraft, own_values: { place: '사무실' } }, undefined, false);
    await store.flush();
    const putOps = requests
      .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
      .flatMap(r => r.batch.commands.flatMap(c => c.ops))
      .filter((op): op is Extract<TuOp, { kind: 'repeat.put' }> => op.kind === 'repeat.put');
    assert.equal(putOps.length, 1);
    assert.equal('own_values' in putOps[0].row, false, 'createFromLine never sends own_values when writeExtras=false');

    const peerRepId = newRepeatId();
    peerSend([{
      kind: 'repeat.put', id: peerRepId, opId: newOpId(), at: CLOCK + 100,
      row: { title: '읽기 호환 반복', rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' }, own_values: { place: '강남', duration: '45분' } },
    }]);
    peerSend([{
      kind: 'occ.put', id: peerRepId, opId: newOpId(), at: CLOCK + 200, base: 0, day: TODAY,
      value: { title_snapshot: '오늘만 수정', own_values: { place: '한강' } },
    }]);
    await store.flush();
    const pulledRep = store.getRepeats().find(r => r.id === peerRepId)!;
    const pulledOcc = occurrenceOf(store, peerRepId, TODAY)!;
    assert.deepEqual(pulledRep.own_values, { place: '강남', duration: '45분' }, 'Step A pulls and reads repeat own_values');
    assert.deepEqual(pulledOcc.ext.own_values, { place: '한강' }, 'Step A pulls and reads occurrence ext.own_values');
    assert.deepEqual(resolveRepeatExtras(pulledRep, pulledOcc), { place: '한강', duration: '45분' });

    assert.equal('own_values' in getDraft(pulledRep, false), false);
    const splitOp = buildRepeatSplitOp(pulledRep, DAY2, {
      ...getDraft(pulledRep, false), start_date: DAY2, ends: remainingEnd(pulledRep, DAY2), own_values: { place: '금지' },
    }, undefined, false);
    assert.equal('own_values' in splitOp.row, false, 'buildRepeatSplitOp omits own_values when gate is false');
    const promoteOp = buildPromoteSplitOp(pulledRep, TODAY, pulledOcc, { includeMemo: false, writeExtras: false })!;
    assert.equal('own_values' in promoteOp.row, false, 'buildPromoteSplitOp omits own_values when gate is false');
    const occEdit = buildOccurrenceEditOp(pulledRep, TODAY, { memo: '메모', own_values: { place: '금지' } }, pulledOcc, undefined, false);
    assert.equal('own_values' in occEdit.value, false, 'buildOccurrenceEditOp omits own_values when gate is false');
    requests.length = 0;
    await setOccurrence(store, pulledRep, TODAY, { memo: '메모2', own_values: { place: '금지' } }, undefined, false);
    await store.flush();
    const occSent = requests
      .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
      .flatMap(r => r.batch.commands.flatMap(c => c.ops))
      .filter((op): op is Extract<TuOp, { kind: 'occ.put' }> => op.kind === 'occ.put');
    assert.ok(occSent.every(o => !('own_values' in o.value)), 'setOccurrence never sends own_values when gate is false');
    requests.length = 0;
    await splitSeries(store, pulledRep, DAY2, { ...getDraft(pulledRep, false), start_date: DAY2, own_values: { place: '금지' } }, false);
    await store.flush();
    const splitSent = requests
      .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
      .flatMap(r => r.batch.commands.flatMap(c => c.ops))
      .filter((op): op is Extract<TuOp, { kind: 'repeat.split' }> => op.kind === 'repeat.split');
    assert.equal(splitSent.length, 1);
    assert.equal('own_values' in splitSent[0].row, false, 'splitSeries never sends own_values when gate is false');
    const dOps = detachOps(store, pulledRep, TODAY, { do_unit: 'day', do_date: DAY2, do_time: '09:00' }, pulledOcc, false);
    assert.equal(dOps.some(o => o.kind === 'task.set' && o.group === 'extra'), false, 'detachOps carries no repeat own_values when gate is false');
  }, { repeatExtrasWrite: false });
});

test('11. Step B + r5 P1 gate on replay: send-time stripping applies ONLY when flag is false, and default flag=true sends queued repeat own_values intact', async () => {
  assert.equal(REPEAT_EXTRAS_WRITE, true);

  // (A) Flag = false: pending queue (outbox + persisted batch), detach carry-over, and split carry-over strip own_values at send time while keeping other fields
  await withFixture(async ({ store, requests, database }) => {
    const baseRepId = newRepeatId();
    await store.commitOps([{
      kind: 'repeat.put', id: baseRepId, opId: newOpId(), at: CLOCK,
      row: { title: '원본 반복', rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' }, goal: { target: 8, unit: '잔' } },
    }]);
    await store.flush();
    const baseRep = store.getRepeats().find(r => r.id === baseRepId)!;
    assert.ok(baseRep.seq > 0);
    requests.length = 0;

    const splitOpId = newOpId();
    const splitNewId = newRepeatId();
    const stepBSplitOp: TuOp = {
      kind: 'repeat.split', id: baseRep.id, opId: splitOpId, at: CLOCK + 10, base: baseRep.seq, day: DAY2, newId: splitNewId,
      row: { title: 'Step B 분할 제목', memo: '분할 메모', rule: { freq: 'daily' }, start_date: DAY2, ends: { kind: 'none' }, goal: { target: 8, unit: '잔' }, own_values: { place: '공원', cost: '1만원' } },
    };
    const batchId = newBatchId();
    const cmdId = newCmdId();

    const stepBPutId = newRepeatId();
    const stepBPutOp: TuOp = {
      kind: 'repeat.put', id: stepBPutId, opId: newOpId(), at: CLOCK + 20,
      row: { title: 'Step B 새 반복', memo: '새 반복 메모', rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' }, own_values: { place: '헬스장', duration: '45분' } },
    };
    const occMixedOp: TuOp = {
      kind: 'occ.put', id: baseRep.id, opId: newOpId(), at: CLOCK + 30, base: 0, day: TODAY,
      value: { memo: '이번 회차 메모', own_values: { place: '한강' } },
    };
    const occOnlyExtrasOp: TuOp = {
      kind: 'occ.put', id: baseRep.id, opId: newOpId(), at: CLOCK + 35, base: 0, day: TODAY,
      value: { own_values: { supplies: '물통' } },
    };
    const detachedWithGoalId = newTaskId();
    const detachWithGoalOps: TuOp[] = [
      { kind: 'task.put', id: detachedWithGoalId, opId: newOpId(), at: CLOCK + 40, row: { title: '떼어낸 목표 할 일', do_unit: 'day', do_date: DAY2, sort_key: 'A' } },
      { kind: 'task.set', id: detachedWithGoalId, opId: newOpId(), at: CLOCK + 41, base: 0, group: 'extra', value: { own_values: { place: '헬스장', goal: { target: 8, unit: '잔' } } } },
      { kind: 'occ.put', id: baseRep.id, opId: newOpId(), at: CLOCK + 42, base: 0, day: TODAY, value: { status: 'detached', detached_task_id: detachedWithGoalId } },
    ];
    const detachedOnlyExtraId = newTaskId();
    const detachOnlyExtraOps: TuOp[] = [
      { kind: 'task.put', id: detachedOnlyExtraId, opId: newOpId(), at: CLOCK + 50, row: { title: '떼어낸 일반 할 일', do_unit: 'day', do_date: DAY2, sort_key: 'B' } },
      { kind: 'task.set', id: detachedOnlyExtraId, opId: newOpId(), at: CLOCK + 51, base: 0, group: 'extra', value: { own_values: { place: '카페', cost: '5천원' } } },
      { kind: 'occ.put', id: stepBPutId, opId: newOpId(), at: CLOCK + 52, base: 0, day: TODAY, value: { status: 'detached', detached_task_id: detachedOnlyExtraId } },
    ];
    const normalTaskId = newTaskId();
    const normalTaskOps: TuOp[] = [
      { kind: 'task.put', id: normalTaskId, opId: newOpId(), at: CLOCK + 60, row: { title: '일반 할 일', do_unit: 'day', do_date: TODAY, sort_key: 'C' } },
      { kind: 'task.set', id: normalTaskId, opId: newOpId(), at: CLOCK + 61, base: 0, group: 'extra', value: { own_values: { place: '사무실' } } },
    ];

    await database.change('meta', s => {
      const k1 = ++s.meta.serial;
      s.outbox.set(k1, { key: k1, cmdId, ops: [stepBSplitOp], createdAt: CLOCK + 10, batchId });
      s.meta.batch = {
        schema: 'flowme-tu-batch/1', epoch: s.meta.epoch, deviceId: s.meta.deviceId, batchId, cursor: s.meta.cursor,
        commands: [{ cmdId, ops: [stepBSplitOp] }],
      };
      for (const ops of [[stepBPutOp], [occMixedOp], [occOnlyExtrasOp], detachWithGoalOps, detachOnlyExtraOps, normalTaskOps]) {
        const key = ++s.meta.serial;
        s.outbox.set(key, { key, cmdId: newCmdId(), ops, createdAt: CLOCK + 20 });
      }
    });

    await store.flush();
    assert.equal(store.getHeld().length, 0, 'all replayed commands succeed cleanly without shape rejection');

    const sentOps = requests
      .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
      .flatMap(r => r.batch.commands.flatMap(c => c.ops));

    const sentSplit = sentOps.find((o): o is Extract<TuOp, { kind: 'repeat.split' }> => o.opId === splitOpId)!;
    assert.ok(sentSplit);
    assert.equal(sentSplit.row.title, 'Step B 분할 제목');
    assert.equal(sentSplit.row.memo, '분할 메모');
    assert.deepEqual(sentSplit.row.goal, { target: 8, unit: '잔' });
    assert.equal(Object.hasOwn(sentSplit.row, 'own_values'), false, 'persisted batch repeat.split stripped own_values at send time');

    const sentPut = sentOps.find((o): o is Extract<TuOp, { kind: 'repeat.put' }> => o.id === stepBPutId)!;
    assert.ok(sentPut);
    assert.equal(sentPut.row.title, 'Step B 새 반복');
    assert.equal(sentPut.row.memo, '새 반복 메모');
    assert.equal(Object.hasOwn(sentPut.row, 'own_values'), false, 'queued repeat.put stripped own_values at send time');

    const sentMixedOcc = sentOps.find((o): o is Extract<TuOp, { kind: 'occ.put' }> => o.opId === occMixedOp.opId)!;
    assert.ok(sentMixedOcc);
    assert.equal(sentMixedOcc.value.memo, '이번 회차 메모');
    assert.equal(Object.hasOwn(sentMixedOcc.value, 'own_values'), false, 'mixed occ.put stripped own_values');
    assert.equal(sentOps.some(o => o.opId === occOnlyExtrasOp.opId), false, 'extras-only occ.put dropped cleanly');

    const sentDetachGoalExtra = sentOps.find(
      (o): o is Extract<TuOp, { kind: 'task.set'; group: 'extra' }> => o.kind === 'task.set' && o.group === 'extra' && o.id === detachedWithGoalId,
    )!;
    assert.ok(sentDetachGoalExtra);
    assert.deepEqual(sentDetachGoalExtra.value.own_values, { goal: { target: 8, unit: '잔' } });

    assert.equal(sentOps.some(o => o.kind === 'task.set' && o.group === 'extra' && o.id === detachedOnlyExtraId), false);
    assert.equal(sentOps.some(o => o.kind === 'task.put' && o.id === detachedOnlyExtraId), true);
    assert.equal(sentOps.some(o => o.kind === 'occ.put' && o.value.detached_task_id === detachedOnlyExtraId), true);

    const sentNormalExtra = sentOps.find(
      (o): o is Extract<TuOp, { kind: 'task.set'; group: 'extra' }> => o.kind === 'task.set' && o.group === 'extra' && o.id === normalTaskId,
    )!;
    assert.deepEqual(sentNormalExtra.value.own_values, { place: '사무실' });
  }, { repeatExtrasWrite: false });

  // (B) Default Step B (REPEAT_EXTRAS_WRITE=true): send-time stripping does NOT apply; repeat own_values transmit intact
  await withFixture(async ({ store, requests }) => {
    const repId = newRepeatId();
    const nextRepId = newRepeatId();
    const detachedId = newTaskId();
    await store.commitOps([{
      kind: 'repeat.put', id: repId, opId: newOpId(), at: CLOCK,
      row: { title: 'Step B 반복', rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' }, own_values: { place: '헬스장', cost: '8만원', supplies: '운동복', duration: '1시간' } },
    }]);
    await store.flush();
    const seeded = store.getRepeats().find(r => r.id === repId)!;
    requests.length = 0;

    await store.commitOps([{
      kind: 'repeat.split', id: repId, opId: newOpId(), at: CLOCK + 10, base: seeded.seq, day: DAY2, newId: nextRepId,
      row: { title: 'Step B 분할', rule: { freq: 'daily' }, start_date: DAY2, ends: { kind: 'none' }, own_values: { place: '공원', cost: '무료', supplies: '물통', duration: '45분' } },
    }]);
    await store.commitOps([
      { kind: 'task.put', id: detachedId, opId: newOpId(), at: CLOCK + 20, row: { title: '떼어낸 할 일', do_unit: 'day', do_date: DAY2, sort_key: 'A' } },
      { kind: 'task.set', id: detachedId, opId: newOpId(), at: CLOCK + 21, base: 0, group: 'extra', value: { own_values: { place: '헬스장', duration: '1시간' } } },
      { kind: 'occ.put', id: repId, opId: newOpId(), at: CLOCK + 22, base: 0, day: TODAY, value: { status: 'detached', detached_task_id: detachedId } },
    ]);
    await store.flush();
    assert.equal(store.getHeld().length, 0);

    const sentOps = requests
      .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
      .flatMap(r => r.batch.commands.flatMap(c => c.ops));
    const sentSplit = sentOps.find((o): o is Extract<TuOp, { kind: 'repeat.split' }> => o.kind === 'repeat.split' && o.newId === nextRepId)!;
    assert.deepEqual(sentSplit.row.own_values, { place: '공원', cost: '무료', supplies: '물통', duration: '45분' });
    const sentDetachExtra = sentOps.find(
      (o): o is Extract<TuOp, { kind: 'task.set'; group: 'extra' }> => o.kind === 'task.set' && o.group === 'extra' && o.id === detachedId,
    )!;
    assert.deepEqual(sentDetachExtra.value.own_values, { place: '헬스장', duration: '1시간' });
  });
});
