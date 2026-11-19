import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,existsSync } from 'node:fs';
import { dirname,resolve } from 'node:path';
import ts from 'typescript';
import { createProgramPrivateSpace } from '../../../../lib/flow/integrated-poc/program-data';
import { alphaUiRecoveryKey,ALPHA_UI_RECOVERY_SCHEMA } from '../../../../lib/flow/integrated-poc/alpha-ui-recovery';
import { canonicalJson } from '../../../../lib/flow/integrated-poc/alpha-persistence/json';
import { alphaRecoveryKey } from '../../../../lib/flow/integrated-poc/alpha-persistence/local-recovery';
import { ALPHA_SYNC_PREFIX } from '../../../../lib/flow/integrated-poc/alpha-sync/recovery';
import { ALPHA_UI_RECOVERY_KEEP_PREFIX } from '../../../../lib/flow/integrated-poc/alpha-ui-recovery-keep';
import { digest,previewSource } from '../../../../lib/flow/task-unit/migration/session';
import { alphaWorkspaceRoute } from '../../../../lib/flow/task-unit/alpha-routes';
import { calculateMigration } from './migration.worker';
import { snapshotDevice } from './device-snapshot';
import { runMigrationWork,type WorkerInput,type WorkerReply } from './work';
const owner='account-a',other='account-b',slot='fixture-slot',tab='flow:poc:personal-workspace:v1:alpha-m3:tab';
const read=(items:[string,string][],reads:string[]=[])=>{
  const values=new Map(items);return {length:values.size,key:(i:number)=>[...values.keys()][i]??null,getItem:(key:string)=>{reads.push(key);return values.get(key)??null;}};
};
test('worker preview returns precisely the same digest as server verification without modifying its input',()=>{
  const account={space:createProgramPrivateSpace()},source={account,sourceToken:digest(account),revision:1};
  const input:WorkerInput={kind:'preview',owner,source,answers:{},lines:[]},before=JSON.stringify(input);
  assert.deepEqual(calculateMigration(input),{kind:'preview',owner,value:previewSource(source,{},[])});
  assert.equal(JSON.stringify(input),before);
});
test('snapshot copies only the active owner and tab; inaccessible and orphaned recovery are never clean',()=>{
  const first=alphaUiRecoveryKey(owner,slot),second=alphaUiRecoveryKey(other,slot);
  const pending=ALPHA_SYNC_PREFIX+slot+':'+encodeURIComponent(alphaRecoveryKey(owner));
  const foreign=ALPHA_UI_RECOVERY_KEEP_PREFIX+encodeURIComponent(other)+':private',keys:string[]=[];
  const raw=canonicalJson({schema:ALPHA_UI_RECOVERY_SCHEMA,ownerId:owner,slotId:slot,drafts:[{raw:'새 글',documentId:'doc',title:'제목'}]});
  const snap=snapshotDevice(owner,read([[foreign,'other']],keys),read([[tab,slot],[first,raw],[second,'other']],keys));
  assert.deepEqual(keys,[tab,first,pending]);assert.ok(!JSON.stringify(snap).includes('other'));
  const job={kind:'device' as const,owner,documents:[],stores:snap};
  const result=calculateMigration(job);assert.equal(result.kind,'device');assert.equal(result.value.ok,true);assert.deepEqual(result.value.lines.map(r=>r.raw),['새 글']);
  const orphan=snapshotDevice(owner,read([]),read([[first,'orphan']],keys));assert.deepEqual(orphan.session,[[first,'']]);
  const broken=calculateMigration({...job,stores:orphan});assert.equal(broken.kind,'device');assert.equal(broken.value.ok,false);
  const inaccessible=calculateMigration({...job,stores:{...snap,complete:false}});assert.equal(inaccessible.kind,'device');assert.equal(inaccessible.value.ok,false);
});
test('a stale owner, abort and worker failure each release the worker without accepting a late response',async()=>{
  let stops=0;
  const request={kind:'device' as const,owner,documents:[],stores:{local:[],session:[],complete:true}};
  function port(){return {onmessage:null as Worker['onmessage'],onerror:null as Worker['onerror'],onmessageerror:null as Worker['onmessageerror'],
    postMessage:()=>{},terminate:()=>{stops++;}};}
  function deliver(p:ReturnType<typeof port>,reply:WorkerReply){p.onmessage?.call({} as Worker,new MessageEvent('message',{data:reply}));}
  const a=port(),one=runMigrationWork(request,undefined,()=>a);
  deliver(a,{kind:'device',owner:other,value:{ok:true,lines:[]}});await assert.rejects(one,/worker-failed/);
  const b=port(),controller=new AbortController(),two=runMigrationWork(request,controller.signal,()=>b);controller.abort();
  await assert.rejects(two,/session-changed/);assert.equal(stops,2);
  deliver(b,{kind:'device',owner,value:{ok:true,lines:[{doc_id:'untimely',raw:'old',line_index:0}]}});
  const c=port(),three=runMigrationWork(request,undefined,()=>c);deliver(c,{kind:'failed',owner});await assert.rejects(three,/worker-failed/);
});
test('preview and device codecs are reachable from the worker only; the migration URL has no second TU client entry',()=>{
  function graph(entry:string){
    const seen=new Set<string>();function trace(file:string){
      if(seen.has(file))return;seen.add(file);
      const ast=ts.createSourceFile(file,readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true);
      for(const stmt of ast.statements){
        if(!ts.isImportDeclaration(stmt)&&!ts.isExportDeclaration(stmt))continue;
        if(ts.isImportDeclaration(stmt)&&stmt.importClause?.isTypeOnly||ts.isExportDeclaration(stmt)&&stmt.isTypeOnly)continue;
        const spec=stmt.moduleSpecifier;if(!spec||!ts.isStringLiteral(spec)||!spec.text.startsWith('.'))continue;
        const base=resolve(dirname(file),spec.text);const next=['.ts','.tsx','/index.ts'].map(x=>base+x).find(existsSync);
        if(next)trace(next);
      }
    }
    trace(resolve(__dirname,entry));return [...seen].map(file=>file.replaceAll('\\','/'));
  }
  const heavy=['task-unit/migration/plan.ts','task-unit/migration/device-leavings.ts','alpha-persistence/recovery-codec.ts'];
  const main=graph('MigrationApp.tsx'),worker=graph('migration.worker.ts');
  for(const name of heavy){assert.ok(!main.some(path=>path.endsWith(name)),name);assert.ok(worker.some(path=>path.endsWith(name)),name);}
  const exportUi=graph('../export/ExportSheet.tsx');
  for(const name of ['task-unit/export/text.ts','task-unit/export/calendar.ts']){
    assert.ok(!exportUi.some(path=>path.endsWith(name)),name);
    assert.ok(worker.some(path=>path.endsWith(name)),name);
  }
  const params=new URLSearchParams('view=archive');
  assert.deepEqual(alphaWorkspaceRoute('/alpha/migration',params,true),{kind:'rewrite',pathname:'/alpha/tu',migration:true});
  assert.equal(alphaWorkspaceRoute('/alpha/migration',params,false),null);
});
