import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { carriesV14 } from '../server/read-gate';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { newBatchId, newCmdId, newDeviceId, newFolderId, newOpId } from './ids';
import type { TuOp } from './ops';
import { isTuApplyResult, isTuOp, isTuPullResult, type TuOpenValue, type TuRequest } from './wire';

// 폴더 보관 (묶음 v1.4, mockup M1): folder.set {closed_on} writes tu_folders_v1.closed_on. Synthetic rows only.
const owner = 'synthetic-folder-close', day = '2026-12-03', now = Date.parse(day + 'T09:00:00Z');
const head = (id: string) => ({ id, at: now, opId: newOpId() });

test('wire: folder.set / folder.put take closed_on as a date or null; anything else is refused', () => {
  const folder = newFolderId();
  for (const closed_on of [day, null]) assert.ok(isTuOp({ ...head(folder), kind: 'folder.set', base: 0, value: { closed_on } }), String(closed_on));
  for (const closed_on of ['2026-13-01', '2026-12-3', 3, true, '']) {
    assert.equal(isTuOp({ ...head(folder), kind: 'folder.set', base: 0, value: { closed_on } }), false, JSON.stringify(closed_on));
  }
  assert.ok(isTuOp({ ...head(folder), kind: 'folder.put', row: { title: '지난 이사', sort_key: 'K', closed_on: day } }));
  assert.ok(carriesV14({ ...head(folder), kind: 'folder.set', base: 0, value: { closed_on: day } }));
  assert.ok(carriesV14({ ...head(folder), kind: 'folder.set', base: 0, value: { closed_on: null } }), 'opening again needs the new SQL too');
  assert.ok(carriesV14({ ...head(folder), kind: 'folder.put', row: { title: '지난 이사', sort_key: 'K', closed_on: day } }));
  assert.equal(carriesV14({ ...head(folder), kind: 'folder.set', base: 0, value: { title: '이사', pinned: true } }), false);
});

test('store + memory server: put away, open again, undo; the mark sits with the other folder properties', async () => {
  const server = new TuMemoryBackend([owner], () => now), data = new Map<string, string>();
  const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
  const s = await createTuStore({ owner, open, database: memoryDatabase({ durable: true }), autoSync: false, now: () => now, online: () => true,
    storage: { getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: k => { data.delete(k); } },
    transport: async r => server.handle(owner, r) });
  const serverFolder = (id: string) => {
    const pulled = server.handle(owner, { kind: 'pull', cursor: 0, max: 500 });
    assert.ok(isTuPullResult(pulled) && pulled.ok);
    return pulled.value.rows.folders.find(f => f.id === id)!;
  };
  try {
    const folder = newFolderId();
    await s.putFolder(folder, '이사', 'K', { pinned: true }); await s.flush();
    await s.updateFolder(folder, { closed_on: day }); await s.flush();
    assert.equal(s.getFolders()[0].closed_on, day);
    assert.equal(serverFolder(folder).closed_on, day);
    assert.ok((serverFolder(folder).ext.folderMarks as Record<string, unknown>).closed_on, 'its mark is a folder property mark');
    assert.equal(serverFolder(folder).pinned, true, 'other properties stay');
    await s.undo(); await s.flush();
    assert.equal(s.getFolders()[0].closed_on, null, 'undo opens it again');
    assert.equal(serverFolder(folder).closed_on, null);
    await s.updateFolder(folder, { closed_on: day }); await s.flush();
    await s.updateFolder(folder, { closed_on: null }); await s.flush();
    assert.equal(serverFolder(folder).closed_on, null, '다시 열기');
    // Same value again: nothing to write.
    const peer = newDeviceId();
    const send = (ops: TuOp[]) => {
      const req: TuRequest = { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: peer,
        commands: [{ cmdId: newCmdId(), ops }] } };
      const r = server.handle(owner, req);
      assert.ok(isTuApplyResult(r) && r.ok);
      return r.value.results[0].result;
    };
    assert.equal(send([{ ...head(folder), kind: 'folder.set', base: serverFolder(folder).seq, value: { closed_on: null } }]), 'noop');
  } finally { s.close(); }
});

test('SQL: tu_folder_stage2 in 20261204100000 takes closed_on, and its md5 is pinned in the guard, precheck and verify', () => {
  const read = (p: string) => readFileSync(new URL('../../../../supabase/' + p, import.meta.url), 'utf8').replace(/\r/g, '');
  const mig = read('migrations/20261204100000_flowme_tu_batch_v14.sql');
  const md5 = (s: string) => createHash('md5').update(s).digest('hex');
  const body = (sql: string) => /function flowme_private\.tu_folder_stage2\(op jsonb, mark jsonb\)[\s\S]*?as \$folder\$([\s\S]*?)\$folder\$/.exec(sql)![1];
  const base = md5(body(read('migrations/20261118132420_flowme_tu_stage2.sql')));
  const applied = md5(body(mig));
  assert.equal(base, '33660a00f6adc9b6d500b2243b741bde');
  const fn = body(mig);
  assert.match(fn, /props text\[\] := array\['title','sort_key','color','icon','end_date','pinned','memo','closed_on'\];/);
  assert.match(fn, /or \(p \? 'closed_on' and not flowme_private\.tu_date_internal_v1\(p->'closed_on'\)\)/);
  assert.match(fn, /marks:=marks-array\['color','icon','pinned','end_date','closed_on'\];/);
  assert.match(fn, /\(title,sort_key,color,icon,end_date,pinned,closed_on\)=\(select r\.title,r\.sort_key,r\.color,r\.icon,r\.end_date,r\.pinned,r\.closed_on from/);
  // Apart from closed_on, the body is the stage2 one.
  const plain = (s: string) => s.replace(/,'closed_on'|,closed_on|,r\.closed_on|,\(p->>'closed_on'\)::date|\n\s+or \(p \? 'closed_on'[^\n]*/g, '');
  assert.equal(plain(fn), body(read('migrations/20261118132420_flowme_tu_stage2.sql')));
  assert.ok(mig.includes(`expected ${base} or ${applied} got %`), 'migration guard');
  assert.ok(mig.includes('revoke all on function flowme_private.tu_folder_stage2(jsonb,jsonb) from public, anon, authenticated, service_role;'));
  const pre = read('operator/20261204100000_flowme_tu_batch_v14_precheck.sql');
  assert.ok(pre.includes(`when '${base}' then 'PASS_BASE|'`) && pre.includes(`when '${applied}' then 'PASS_APPLIED|'`), 'precheck');
  const ver = read('operator/20261204100000_flowme_tu_batch_v14_verify.sql');
  assert.ok(ver.includes(`expected ${applied} got %`) && ver.includes("'flowme_private.tu_folder_stage2(jsonb,jsonb)','execute'"), 'verify md5 + ACL');
  // Every function the migration replaces is pinned with its applied md5 in verify.
  for (const m of mig.matchAll(/create or replace function ([\w.]+)\([^)]*\)[\s\S]*?as \$(\w*)\$([\s\S]*?)\$\2\$/g)) {
    assert.ok(ver.includes(`expected ${md5(m[3])} got %`), m[1] + ' ' + md5(m[3]));
  }
});
