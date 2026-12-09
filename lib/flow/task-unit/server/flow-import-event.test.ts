// 일정 줄 2a 위험 2 (server/flow-import.ts): when a Flow import gets its first date, a past step that is an 일정 keeps its own
// day. It is never pulled to today, and 했어요 does not end it (an 일정 has no 끝냄). A plain task still works as before.
import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {newBatchId,newCmdId,newDeviceId,newFolderId,newOpId} from '../model/ids';
import type {TuOp} from '../model/ops';
import type {FlowDraft,FlowStep} from '../flow/types';
import {kindOp,toEventOps} from '../model/event';
import {memoryFlow} from './flow-handler';
import {TuMemoryBackend} from './memory-backend';

const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002',stamp=Date.UTC(2026,10,19),today='2026-11-19';
const when=(offset:number):FlowStep=>({id:'step-'+String(offset).replace('-','m'),title:'단계 '+offset,description:'',completion:'',sourceUrl:'',caution:'',
  when:{unit:'day',offset},time:null,dueOffset:null,subchecks:[],repeat:null});
const draft:FlowDraft={title:'합성 계획',summary:'',source:{kind:'mine',label:'',url:''},anchor:'last',authorLabel:'작성자',
  steps:[when(-8),when(-6),when(-5),when(0)]};

test('위험 2: a past 일정 keeps its day when the import gets its first date; 했어요 does not end it',()=>{
  const db=new TuMemoryBackend([a,b],()=>stamp),folderId=newFolderId();
  const op=(owner:string,o:TuOp)=>{
    const reply=db.handle(owner,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),deviceId:newDeviceId(),commands:[{cmdId:newCmdId(),ops:[o]}]}});
    assert.ok(reply.ok&&reply.value&&'results' in reply.value);return reply.value.results[0];
  };
  op(a,{kind:'folder.put',id:folderId,opId:newOpId(),at:stamp,row:{title:'폴더',sort_key:'A',memo:''}});
  const run=(owner:string,body:Record<string,unknown>)=>memoryFlow(db,owner,{requestId:randomUUID(),epoch:1,...body},stamp);
  const created=run(a,{kind:'draft.create',draft,folderId});
  run(a,{kind:'flow.publish',flowId:created.flowId!,base:created.flows[0].seq,confirmed:true});
  const res=run(b,{kind:'import.create',flowId:created.flowId!,versionId:created.versionId!,folderName:'가져온 폴더',today,
    choice:{anchor:null,selected:draft.steps.map(s=>s.id),past:{}}});
  const i=res.imports[0];
  const byStep=(stepId:string)=>{const s=db.flowSnapshot(b);const item=s.imports[0].items.find(m=>m.stepId===stepId&&!m.parentId);return s.tasks.find(t=>t.id===item!.id)!;};
  // The taker makes two past steps 일정 (an undated row can be one too: it reads as a 소제목 until it has a day).
  for(const id of ['step-m8','step-m6']){const t=byStep(id);assert.equal(op(b,kindOp(t,'event',{opId:newOpId(),at:stamp})).result,'applied');}
  run(b,{kind:'import.anchor',importId:i.id,base:db.flowSnapshot(b).imports[0].seq,anchor:'2026-11-21',today,
    past:{'step-m6':{action:'done'},'step-m5':{action:'done'}}});
  // 2026-11-21 - 8 = 11/13, -6 = 11/15: past, so a plain task would move to today (11/19).
  const e8=byStep('step-m8'),e6=byStep('step-m6'),t5=byStep('step-m5');
  assert.deepEqual([e8.do_date,e8.status],['2026-11-13','open'],'a past 일정 stays on its day');
  assert.deepEqual([e6.do_date,e6.status],['2026-11-15','open'],'했어요 on an 일정 neither ends nor moves it');
  assert.deepEqual([t5.do_date,t5.status],['2026-11-16','done'],'a plain task taken as done: as before');
  assert.equal(byStep('step-0').do_date,'2026-11-21');
});

test('FIX 11: an 일정 keeps no 마감 when the 기준 날 is counted again',()=>{
  const db=new TuMemoryBackend([a,b],()=>stamp),folderId=newFolderId();
  const send=(owner:string,ops:TuOp[])=>{
    const reply=db.handle(owner,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),deviceId:newDeviceId(),commands:[{cmdId:newCmdId(),ops}]}});
    assert.ok(reply.ok&&reply.value&&'results' in reply.value);return reply.value.results.map(r=>r.result);
  };
  send(a,[{kind:'folder.put',id:folderId,opId:newOpId(),at:stamp,row:{title:'폴더',sort_key:'A',memo:''}}]);
  const due:FlowDraft={...draft,steps:[{...when(3),id:'step-due',dueOffset:5},when(0)]};
  const run=(owner:string,body:Record<string,unknown>)=>memoryFlow(db,owner,{requestId:randomUUID(),epoch:1,...body},stamp);
  const created=run(a,{kind:'draft.create',draft:due,folderId});
  run(a,{kind:'flow.publish',flowId:created.flowId!,base:created.flows[0].seq,confirmed:true});
  const res=run(b,{kind:'import.create',flowId:created.flowId!,versionId:created.versionId!,folderName:'가져온 폴더',today,
    choice:{anchor:'2026-11-21',selected:due.steps.map(s=>s.id),past:{}}});
  const row=()=>{const s=db.flowSnapshot(b);const item=s.imports[0].items.find(m=>m.stepId==='step-due'&&!m.parentId);return s.tasks.find(t=>t.id===item!.id)!;};
  assert.ok(row().due_date,'the step comes with a 마감');
  let n=0;const h=()=>({opId:newOpId(),at:stamp+(++n)});
  assert.deepEqual(send(b,toEventOps(row(),h)),['applied','applied']);
  assert.equal(row().due_date,null);
  run(b,{kind:'import.anchor',importId:res.imports[0].id,base:db.flowSnapshot(b).imports[0].seq,anchor:'2026-11-25',today,all:true});
  assert.equal(row().due_date,null,'no 마감 comes back');
  assert.equal(row().do_date,'2026-11-28','the day still follows the plan');
});
