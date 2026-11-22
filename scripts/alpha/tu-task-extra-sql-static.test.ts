import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';

// task.set group "extra" (장소 · 비용 · 준비물 · 걸리는 시간 in own_values): the three replaced functions are exactly the
// previous bodies plus the intended lines, the rollback restores the previous bodies, and no table changes.
const sql=(dir:string,file:string)=>readFileSync(join('supabase',dir,file),'utf8').replace(/\r\n/g,'\n');
const filename='20261122150000_flowme_tu_task_extra_v1.sql';
const forward=sql('migrations',filename),rollback=sql('rollback',filename);
const core=sql('migrations','20261118124746_flowme_tu_core_v1.sql'),stage2=sql('migrations','20261118132420_flowme_tu_stage2.sql');
const definitions=(source:string)=>new Map([...source.matchAll(/create (?:or replace )?function flowme_private\.(\w+)\(([^$]+?)\)\s+returns[^$]+?as\s+(\$\w*\$)([\s\S]*?)\3;/gi)]
  .map(m=>[m[1],{args:m[2],body:m[4]}]));
const prior=new Map([...definitions(core)].filter(([k])=>k==='tu_value_internal_v1'||k==='tu_write_internal_v1'));
prior.set('tu_edit_internal_v1',definitions(stage2).get('tu_edit_internal_v1')!);
const once=(s:string,a:string,b:string)=>{assert.equal(s.split(a).length,2,a.slice(0,60));return s.replace(a,b);};

test('forward: only the extra group is added to value, write and edit', () => {
  const next=definitions(forward);
  assert.deepEqual([...next.keys()].sort(),['tu_edit_internal_v1','tu_value_internal_v1','tu_write_internal_v1']);
  for(const [name,{args}] of prior)assert.equal(next.get(name)!.args,args,name+' keeps its signature');
  let value=prior.get('tu_value_internal_v1')!.body;
  value=once(value,"when 'parent' then array['parent_id','sort_key']\n  end;","when 'parent' then array['parent_id','sort_key']\n    when 'extra' then array['own_values']\n  end;");
  const v=next.get('tu_value_internal_v1')!.body;
  assert.ok(v.includes("e.k not in ('place','cost','supplies','duration')") && v.includes('tu_text_internal_v1(e.v, 1, 500)'), 'shape check');
  assert.equal(v.replace(/  -- extra:[\s\S]*?\n  end if;\n  if grp = 'done' then/,"  if grp = 'done' then"),value,'value: nothing else changed');
  let write=prior.get('tu_write_internal_v1')!.body;
  write=once(write,'notify_off, parent_id, first_date, postpone_count) =','notify_off, parent_id, first_date, postpone_count, own_values) =');
  write=once(write,'p.parent_id, p.first_date, p.postpone_count\n','p.parent_id, p.first_date, p.postpone_count, p.own_values\n');
  assert.equal(next.get('tu_write_internal_v1')!.body,write,'write: own_values only');
  const edit=once(prior.get('tu_edit_internal_v1')!.body,"'notify','parent') then","'notify','parent','extra') then");
  assert.equal(next.get('tu_edit_internal_v1')!.body,edit,'edit: the allowed groups only');
  assert.match(forward,/^begin;$/m); assert.match(forward,/^commit;$/m);
  assert.doesNotMatch(forward,/\b(alter|create|drop)\s+table\b/i,'no table change');
  assert.equal((forward.match(/^revoke all on function/gm)??[]).length,3,'privileges stay closed');
});

test('rollback restores the previous bodies exactly', () => {
  const back=definitions(rollback);
  for(const [name,{args,body}] of prior){assert.equal(back.get(name)?.args,args);assert.equal(back.get(name)?.body,body,name);}
  assert.match(rollback,/^begin;$/m); assert.match(rollback,/^commit;$/m);
});
