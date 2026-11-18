import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,rmdirSync,unlinkSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {newBatchId,newCmdId,newOpId,newTaskId} from '../../lib/flow/task-unit/model/ids';
import {isTuApplyResult,isTuPullResult,knownTuReply} from '../../lib/flow/task-unit/model/wire';
import {TuMemoryBackend} from '../../lib/flow/task-unit/server/memory-backend';

const sql=(dir:string,file:string)=>readFileSync(join('supabase',dir,file),'utf8').replace(/\r\n/g,'\n');
const filename='20261118143816_flowme_tu_stage3_fix.sql',prior='20261118135916_flowme_tu_stage3.sql';
const forward=sql('migrations',filename),rollback=sql('rollback',filename);
const definitions=(source:string)=>new Map([...source.matchAll(/create (?:or replace )?function flowme_private\.(\w+)\(([^$]+?)\)\s+returns[^$]+?as\s+(\$\w*\$)([\s\S]*?)\3;/gi)]
  .map(m=>[m[1],{args:m[2],body:m[4]}]));

test('the actual first- and second-stage clients accept the deployed core response; newer readers ignore unknown collections',t=>{
  const actor='contract-fixture',server=new TuMemoryBackend([actor]);
  const reply=server.handle(actor,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,deviceId:'test-a',batchId:newBatchId(),
    commands:[{cmdId:newCmdId(),ops:[{kind:'task.put',id:newTaskId(),opId:newOpId(),at:1000,row:{do_unit:'none',title:'fixture',sort_key:'K'}}]}]}});
  const page=server.handle(actor,{kind:'pull',cursor:0,max:500});assert.ok(isTuPullResult(page) && page.ok && isTuApplyResult(reply) && reply.ok);
  const root=mkdtempSync(join(tmpdir(),'flowme-tu-wire-')),files=['model/wire.ts','model/limits.ts','model/ops.ts','model/groups.ts','model/types.ts','compute/dates.ts'];
  const paths:string[]=[],directories:string[]=[root];
  t.after(()=>{for(const path of paths)unlinkSync(path);for(const dir of directories.reverse())rmdirSync(dir);});
  for(const rev of ['7109fbd589d2742f28349196fe625f3b9c5f671c','99ebd48340330f4ba57a97817f393f22137b19ab']){
    const folder=join(root,rev,'task-unit');
    for(const path of [join(root,rev),folder,join(folder,'model'),join(folder,'compute'),join(root,rev,'integrated-poc')]){
      mkdirSync(path);directories.push(path);
    }
    // Frozen wire checks use isTuDate and weekday; reading the wall clock is outside this contract.
    const clock=join(root,rev,'integrated-poc','execution.ts');
    writeFileSync(clock,"export const programLocalDate=()=>{throw Error('wire validation read the clock');};");paths.push(clock);
    const read=createRequire(join(folder,'test.cjs'));
    for(const file of files){
      const source=execFileSync('git',['show',rev+':lib/flow/task-unit/'+file],{encoding:'utf8',windowsHide:true});
      const target=join(folder,file);writeFileSync(target,source);paths.push(target);
    }
    const historical=read('./model/wire.ts') as {isTuApplyResult:(x:unknown)=>boolean;isTuPullResult:(x:unknown)=>boolean};
    assert.ok(historical.isTuApplyResult(reply));assert.ok(historical.isTuPullResult(page));
    assert.ok(!historical.isTuPullResult({...page,value:{...page.value,rows:{...page.value.rows,repeats:[]}}}));
  }
  const future={...page,value:{...page.value,rows:{...page.value.rows,futureThings:[{privateField:'fixture'}]}}};
  assert.ok(isTuPullResult(future));assert.deepEqual(knownTuReply(future),page);
  const extra={...reply,value:{...reply.value,changed:{...reply.value.changed,futureThings:[1]}}};
  assert.ok(isTuApplyResult(extra));assert.deepEqual(knownTuReply(extra),reply);
  assert.ok(!isTuPullResult({...future,value:{...future.value,epoch:-1}}));
  assert.ok(!isTuPullResult({...future,value:{...future.value,rows:{...future.value.rows,tasks:null}}}));
  assert.ok(!isTuPullResult({...future,value:{...future.value,rows:{...future.value.rows,tasks:[{...page.value.rows.tasks[0],owner_id:actor}]}}}));
});

test('SQL correction removes only empty added families, protects each occurrence text and restores historical bodies on rollback',()=>{
  const before=definitions(sql('migrations',prior)),after=definitions(forward),back=definitions(rollback);
  assert.deepEqual([...after.keys()],['tu_page_internal_v1','tu_dispatch_stage3']);
  for(const name of after.keys())assert.deepEqual(back.get(name),before.get(name));
  assert.match(after.get('tu_page_internal_v1')!.body,/member\.name in \('repeats','occurrences','dayMemos','preferences'\) and member\.val='\[\]'::jsonb/);
  const dispatch=after.get('tu_dispatch_stage3')!.body;
  assert.match(dispatch,/as property_name\(name\) where property_name\.name/);
  assert.match(dispatch,/foreach text_field in array array\['title_snapshot','memo'\]/);
  assert.match(dispatch,/prior_mark->>'s'\)::bigint>\(op->>'base'\)::bigint and prior_mark->>'d'<>device/);
  assert.match(dispatch,/fresh->text_field is distinct from patch->text_field/);
  assert.doesNotMatch(forward,/\b(?:grant|create table|alter table|create policy|security definer)\b/i);
});

test('rescan active SQL stages for ambiguous PL/pgSQL locals and unqualified record-set column aliases',()=>{
  const effective=new Map<string,{args:string;body:string}>();
  for(const f of readdirSync('supabase/migrations').filter(n=>/^\d+_flowme_tu_/.test(n) && n<=filename).sort()){
    for(const [name,def] of definitions(sql('migrations',f)))effective.set(name,def);
  }
  assert.ok(effective.size>=27);
  for(const [name,{args,body}] of effective){
    const block=/^\s*declare\s+([\s\S]*?)^\s*begin/gim.exec(body);
    if(!block)continue;
    const vars=new Set([...args.matchAll(/(?:^|,)\s*(\w+)\s+/g),...block[1].matchAll(/(?:^|;)\s*(\w+)\s+/g)].map(m=>m[1].toLowerCase()));
    const code=body.slice(block.index+block[0].length).replace(/--[^\n]*|'(?:''|[^'])*'/g,' ');
    // A bare function-result alias doubles as the column name in PostgreSQL when no explicit column list is given.
    for(const lhs of code.matchAll(/(?:\)|\bflowme_private\.\w+)\s+(?:as\s+)?([a-z_]\w*)\b/gi)){
      assert.ok(!vars.has(lhs[1].toLowerCase()),name+' variable/result alias '+lhs[1]);
    }
  }
});

test('all three stage smoke scripts use a fresh synthetic account, deployed private dispatch and unconditional rollback',()=>{
  const files=readdirSync('supabase/dryrun').filter(n=>n.endsWith('.dryrun.sql') && n.slice(0,14)<='20261118143816').sort();
  assert.equal(files.length,3);
  for(const file of files){
    const src=sql('dryrun',file);assert.match(src,/^begin;/m);assert.match(src,/rollback;\s*$/);
    assert.match(src,/fixture_owner uuid:=pg_catalog.gen_random_uuid\(\)/);assert.match(src,/insert into flowme_private.tu_accounts_v1\(owner_id,state\)/);
    assert.match(src,/tu_operation_internal_v1\(cmd,/);assert.doesNotMatch(src,/\bcommit\b|alpha_command_signing_keys|auth\.users|\bcreate role\b|\bgrant\b/i);
  }
  for(const [n,ops] of [[0,['task.put','task.move','undoOf']],[1,['record.put','undoOf','folder.restore']],
    [2,['settings.set','stage3.undo','repeat.split','occ.put','detached_task_id','trash.purge']]] as const)
    for(const op of ops)assert.ok(sql('dryrun',files[n]).includes(op));
});
