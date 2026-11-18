import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const stage='20261118132420_flowme_tu_stage2.sql';
const core='20261118124746_flowme_tu_core_v1.sql';
const sql=(dir:string,name:string)=>readFileSync('supabase/'+dir+'/'+name,'utf8').replace(/\r\n/g,'\n');
const base=sql('migrations',core),up=sql('migrations',stage),down=sql('rollback',stage);
const functions=(s:string)=>new Map([...s.matchAll(/create (?:or replace )?function (flowme_private\.\w+)\(([^$]+?)\bas\s+(\$\w+\$)([\s\S]*?)\3;/gi)]
  .map(m=>[m[1],{header:m[2],body:m[4]}]));

test('S2-S1 stage 2 leaves the applied core bytes intact and restores every prior private function body',()=>{
  const sha=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex');
  // Fixed Git blobs, plus their exact autocrlf checkout on Windows.
  for(const [dir,lf,crlf] of [
    ['migrations','f1b1e94cc3d883aa65fbb0d484bff5300d239501a89e0ddde53c16f11cfc8a09','2617ac223920114edcef4c17bc501494a4084fb3045089f530182e7690940a28'],
    ['rollback','add3f55e715f32cb7a50fc76399623c231389a1afeb3567dc173d64395d05e05','a6142448594ce350f8d4725a563d8014c5cebb2a9dc2c213b29116f4c4dcbcb6'],
  ]){
    assert.equal(sha(sql(dir,core)),lf);
    assert.ok([lf,crlf].includes(sha(readFileSync('supabase/'+dir+'/'+core))));
  }
  const original=functions(base),forward=functions(up),back=functions(down);
  const added=[...forward.keys()].filter(k=>!original.has(k));
  assert.deepEqual(added,['flowme_private.tu_folder_name_stage2','flowme_private.tu_folder_stage2',
    'flowme_private.tu_progress_stage2','flowme_private.tu_both_stage2','flowme_private.tu_reopen_stage2']);
  assert.ok(back.size>=7);
  for(const [name,def] of back){
    assert.deepEqual(def,original.get(name),name);
    assert.equal(forward.get(name)?.header,def.header,name);
  }
  for(const name of added){
    assert.ok(up.includes('revoke all on function '+name+'('));
    assert.ok(down.includes('drop function '+name+'('));
    assert.match(forward.get(name)!.header,/security invoker set search_path = ''/i);
  }
  for(const s of [up,down]){
    assert.match(s,/^begin;/m);assert.match(s,/commit;\s*$/);
    assert.doesNotMatch(s,/\b(?:create|alter|drop|truncate)\s+(?:table|policy|trigger|schema)|\bgrant\b|delete\s+from|create (?:or replace )?function public\./i);
  }
});
test('S2-S1 stage 2 validates every new operation inside the owner lock and reuses the existing idempotent transaction',()=>{
  const f=functions(up),apply=f.get('flowme_private.tu_apply_v1')!.body;
  assert.match(apply,/where a.owner_id = actor for update/);
  assert.match(apply,/stored.payload <> op/);
  assert.match(apply,/if result_name='rejected' then raise exception/);
  assert.match(apply,/exception when others then[\s\S]*?current_seq := seq_at_start/);
  assert.match(apply,/greatest\(current_seq,\(outcome->>'high'\)::bigint\)/);
  assert.match(apply,/task_count > 50000/);assert.match(apply,/folder_count > 1000/);
  assert.match(apply,/createdTask/);
  const dispatch=f.get('flowme_private.tu_operation_internal_v1')!.body;
  for(const kind of ['folder.put','folder.set','folder.delete','folder.restore','record.put','conflict.resolve','conflict.reopen'])assert.ok(dispatch.includes("'"+kind+"'"));
  for(const name of ['tu_folder_stage2','tu_progress_stage2','tu_both_stage2','tu_reopen_stage2']){
    const b=f.get('flowme_private.'+name)!.body;
    assert.match(b,/actor uuid\s*:=\s*auth.uid\(\)/);
    for(const statement of b.split(';'))if(/\bupdate flowme_private\.tu_/i.test(statement))assert.match(statement,/where\s+\w+\.owner_id\s*=\s*actor/i);
    assert.doesNotMatch(b,/\bexecute\b|flowme_private\.alpha_|auth\.users|security definer/i);
  }
  assert.match(f.get('flowme_private.tu_folder_stage2')!.body,/with recursive included/);
  assert.match(f.get('flowme_private.tu_progress_stage2')!.body,/o\.device_id=mark->>'d'/);
  assert.match(f.get('flowme_private.tu_both_stage2')!.body,/tu_put_internal_v1/);
});
