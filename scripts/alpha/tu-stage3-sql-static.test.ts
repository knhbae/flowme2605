import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const filename='20261118135916_flowme_tu_stage3.sql';
const read=(dir:string,file:string)=>readFileSync('supabase/'+dir+'/'+file,'utf8').replace(/\r\n/g,'\n');
const up=read('migrations',filename),down=read('rollback',filename);
const prev='20261118132420_flowme_tu_stage2.sql',stage2=read('migrations',prev);
const core=read('migrations','20261118124746_flowme_tu_core_v1.sql');
const functions=(s:string)=>new Map([...s.matchAll(/create (?:or replace )?function (flowme_private\.\w+)\(([^$]+?)\bas\s+(\$\w+\$)([\s\S]*?)\3;/gi)]
  .map(m=>[m[1].slice('flowme_private.'.length),{signature:m[2],body:m[4]}]));
const forwards=functions(up),backwards=functions(down);
test('S3 database migration preserves both previous stages and rolls back every replaced function',()=>{
  for(const [dir,hash] of [['migrations','ae55f390731259f4e0a3fc64bfbd548cb9ec229a3b9bfcc2e42b9d07ccbc73be'],
    ['rollback','1af1aa3cf52eba311f3c8cac58122afacffa1508fb14e63f1090d6016d72b9aa']])
    assert.equal(createHash('sha256').update(read(dir,prev)).digest('hex'),hash);
  const old=new Map([...functions(core),...functions(stage2)]);
  for(const [name,definition] of forwards){
    if(old.has(name)){assert.deepEqual(backwards.get(name),old.get(name));assert.equal(old.get(name)?.signature,definition.signature);}
    else{
      assert.match(definition.signature,/security invoker set search_path = ''/);
      assert.ok(up.includes('revoke all on function flowme_private.'+name+'('));assert.ok(down.includes('drop function flowme_private.'+name+'('));
    }
  }
  assert.equal(backwards.size,3);assert.ok(down.includes('require preservation before rollback'));
  for(const source of [up,down]){
    assert.match(source,/^begin;/m);assert.match(source,/commit;\s*$/);assert.doesNotMatch(source,/\bgrant\b|create (?:or replace )?function public\.|auth\.users|create policy|create trigger/i);
  }
});
test('S3 database rows and settings use owner-scoped reads, writes, paging and the signed receipt path',()=>{
  const page=forwards.get('tu_page_internal_v1')!.body,apply=forwards.get('tu_apply_v1')!.body;
  for(const family of ['repeats','occurrences','day_memos']){
    const name='tu_'+family+'_v1';assert.ok(up.includes('create table flowme_private.'+name+' ('));
    for(const directive of ['enable row level security','force row level security'])assert.ok(up.includes('alter table flowme_private.'+name+' '+directive));
    assert.ok(up.includes('revoke all on table flowme_private.'+name+' from public, anon, authenticated, service_role;'));
    assert.ok(page.includes(name+' x where x.owner_id=actor and x.seq>cursor_seq'));
  }
  assert.match(up,/primary key\(owner_id,repeat_id,day\)/);assert.doesNotMatch(up,/references flowme_private\.tu_repeats_v1/);
  assert.match(page,/a\.settings_seq>cursor_seq/);assert.match(page,/a\.purge_floor>cursor_seq/);
  for(const expected of ['where a.owner_id = actor for update','stored.payload <> op','account.epoch','current_seq := seq_at_start','phase3_compound'])assert.ok(apply.includes(expected));
  assert.match(apply,/result_name in \('kept-other','conflict'\)/);
  assert.match(forwards.get('tu_write_stage3')!.body,/on conflict \(owner_id,repeat_id,day\) do update/);
  const dispatch=forwards.get('tu_dispatch_stage3')!.body;
  for(const kind of ['repeat.put','repeat.stop','repeat.split','repeat.delete','repeat.restore','occ.put','memo.put','memo.set','memo.restore','settings.set','stage3.undo','trash.purge'])
    assert.ok(dispatch.includes("'"+kind+"'"));
  assert.match(dispatch,/p\.owner_id=actor and p\.op_id=.*p\.device_id=device/);
  assert.match(dispatch,/p\.epoch=\(select a\.epoch/);assert.match(dispatch,/curr->field is distinct from saved->field/);
  assert.match(dispatch,/old->>'detached_task_id' is distinct from patch->>'detached_task_id'/);
  assert.match(dispatch,/at time zone 'Asia\/Seoul'/);assert.match(dispatch,/\[0-5\]\[0-9\]/);
});
test('S3 database reads stay read-only, family restoration matches its batch, and expiry keeps touched repeat history',()=>{
  for(const name of ['tu_page_internal_v1','tu_read_stage3','tu_matches_stage3','tu_repeat_valid_stage3'])
    assert.doesNotMatch(forwards.get(name)!.body,/\b(?:insert into|delete from|update flowme_private|tu_purge_stage3)\b/i);
  const family=forwards.get('tu_family_stage3')!.body,purge=forwards.get('tu_purge_stage3')!.body;
  assert.match(family,/with recursive tree/);assert.match(family,/t\.delete_batch=batch/);assert.match(family,/t\.id in\(select id from ancestors\)/);
  assert.match(purge,/now\(\)-interval '30 days'/);assert.match(purge,/purge_floor=greatest\(a\.purge_floor,n\)/);
  assert.match(purge,/tu_occurrences_v1 o where o\.owner_id=actor and o\.deleted_at<cutoff/);
  assert.doesNotMatch(purge,/tu_occurrences_v1.*repeat_id/);
});
