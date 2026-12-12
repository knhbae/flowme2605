import assert from 'node:assert/strict';
import test from 'node:test';
import type {FlowDraft,FlowPublic,FlowStep,TakeChoice} from './types';
import {planPutOps,PlanPutError} from './plan-ops';
import {createImport} from '../server/flow-import';
import {blankRows,type Plan} from '../server/flow-state';
import {TuMemoryBackend} from '../server/memory-backend';
import {newBatchId,newCmdId,newDeviceId,newFolderId,newOpId} from '../model/ids';
import type {TuOp} from '../model/ops';

const owner='00000000-0000-4000-8000-000000000001',stamp=Date.UTC(2026,10,19),today='2026-11-19';
const step=(id:string,offset:number,extra:Partial<FlowStep>={}):FlowStep=>({id,title:'단계 '+id,description:'설명 '+id,completion:'',sourceUrl:'',caution:'',
  when:{unit:'day',offset},time:null,dueOffset:null,subchecks:[],repeat:null,...extra});
const draft:FlowDraft={title:'이사 준비',summary:'',authorLabel:'',source:{kind:'mine',label:'',url:''},anchor:'last',steps:[
  step('step-old',-40),step('step-gone',-30),step('step-a',-8,{time:'09:30',dueOffset:-6,subchecks:[{id:'check-a',title:'준비물'},{id:'check-b',title:'영수증'}]}),
  step('step-w',-14,{when:{unit:'week',offset:-1}}),step('step-r',-3,{repeat:{rule:{freq:'daily'},count:3,untilOffset:null}}),step('step-day',0)]};
const choice:TakeChoice={anchor:'2026-12-15',selected:draft.steps.map(s=>s.id),past:{'step-old':{action:'done'},'step-gone':{action:'today'}}};

function backend(){
  const db=new TuMemoryBackend([owner],()=>stamp);
  const apply=(ops:TuOp[])=>{
    const reply=db.handle(owner,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),deviceId:newDeviceId(),commands:[{cmdId:newCmdId(),ops}]}});
    assert.ok(reply.ok&&reply.value&&'results' in reply.value);return reply.value.results;
  };
  return {db,apply};
}

test('multiple supplies lines fit a single public field or stay intact in an older draft',()=>{
  const current={folders:[],tasks:[],repeats:[]};
  const first='🧤'.repeat(497);
  for(const repeat of [null,{rule:{freq:'daily' as const},count:null,untilOffset:null}]){
    const words=(last:string)=>`준비물: ${first}\n준비물: ${last}\n메모: 따로 보관`;
    const request=(last:string)=>({draft:{...draft,steps:[step('supplies',0,{description:words(last),repeat})]},
      choice:{...choice,selected:['supplies']},folderName:'준비',today});
    const {db,apply}=backend();
    apply(planPutOps(current,{...request('끈'),editingPlan:true}).ops);
    const state=db.flowSnapshot(owner);
    const item=repeat?state.repeats[0]:state.tasks[0];
    assert.deepEqual(item.own_values,{supplies:first+', 끈'});
    assert.equal(item.memo,'메모: 따로 보관');
    assert.throws(()=>planPutOps(current,{...request('긴끈'),editingPlan:true}),
      (error:unknown)=>error instanceof PlanPutError&&error.reason==='supplies-too-long');
    const legacy=backend();
    legacy.apply(planPutOps(current,request('긴끈')).ops);
    const kept=legacy.db.flowSnapshot(owner);
    assert.equal((repeat?kept.repeats[0]:kept.tasks[0]).memo,words('긴끈'));
  }
});

test('an unpublished plan lands exactly where createImport would put it, as ordinary operations the server accepts',()=>{
  const {db,apply}=backend();
  // The server path for a published Flow, for comparison.
  const s=db.flowSnapshot(owner),p:Plan={rows:blankRows(),removedDrafts:[],from:s.cursor,to:s.cursor,epoch:s.epoch,outcome:{},publication:null};
  const flow:FlowPublic={...draft,flowId:'flow-synthetic',versionId:'fver-synthetic',number:1,publishedAt:'2026-11-01T00:00:00Z'};
  createImport(s,p,flow,{choice,folderName:'이사',today},new Date(stamp).toISOString());
  const result=planPutOps({folders:[],tasks:[],repeats:[]},{draft,choice,folderName:'이사',today},stamp);
  assert.equal(result.affected,p.outcome.affected);
  const results=apply(result.ops);
  assert.ok(results.every(r=>r.result==='applied'),JSON.stringify(results.filter(r=>r.result!=='applied')));
  const after=db.flowSnapshot(owner);
  const folder=after.folders.find(f=>f.id===result.folderId)!;
  assert.equal(folder.title,'이사');
  const pick=(t:{title:string;memo:string|null;status:string;percent:number;done_on:string|null;do_unit:string;do_date:string|null;do_time:string|null;due_date:string|null;sort_key:string})=>
    ({title:t.title,memo:t.memo,status:t.status,percent:t.percent,done_on:t.done_on,do_unit:t.do_unit,do_date:t.do_date,do_time:t.do_time?.slice(0,5)??null,due_date:t.due_date,sort_key:t.sort_key});
  const mine=after.tasks.filter(t=>t.folder_id===folder.id||after.tasks.some(r=>r.id===t.parent_id&&r.folder_id===folder.id));
  const roots=(list:typeof mine)=>list.filter(t=>!t.parent_id).map(pick).sort((a,b)=>a.sort_key.localeCompare(b.sort_key));
  assert.deepEqual(roots(mine),roots(p.rows.tasks as typeof mine));
  const kids=(list:typeof mine)=>list.filter(t=>t.parent_id).map(t=>({...pick(t),parent:list.find(r=>r.id===t.parent_id)!.title})).sort((a,b)=>(a.parent+a.sort_key).localeCompare(b.parent+b.sort_key));
  assert.deepEqual(kids(mine),kids(p.rows.tasks as typeof mine));
  const rep=(r:{title:string;memo:string|null;time:string|null;checklist:unknown;rule:unknown;start_date:string;ends:unknown})=>({title:r.title,memo:r.memo,time:r.time,checklist:r.checklist,rule:r.rule,start_date:r.start_date,ends:r.ends});
  assert.deepEqual(after.repeats.filter(r=>r.folder_id===folder.id).map(rep),p.rows.repeats.map(rep));
  // The past step chosen as done is done today, the one moved to today sits on today.
  assert.equal(mine.find(t=>t.title==='단계 step-old')!.status,'done');
  assert.equal(mine.find(t=>t.title==='단계 step-gone')!.do_date,today);
  assert.equal(mine.filter(t=>t.parent_id).length,2);
  // No Flow request, import row or origin: an ordinary folder.
  assert.equal(after.imports.length,0);
  assert.ok(result.ops.every(op=>!JSON.stringify(op).includes('import_id')));
});

test('the same refusals as an import: invalid input, taken folder name, nothing selected',()=>{
  const folders=[{id:newFolderId(),title:'이사',parent_id:null,deleted_at:null}] as never;
  const reason=(f:()=>unknown)=>{try{f();return 'none';}catch(e){return e instanceof PlanPutError?e.reason:'other';}};
  assert.equal(reason(()=>planPutOps({folders,tasks:[],repeats:[]},{draft,choice,folderName:' 이사 ',today})),'folder-name');
  assert.equal(reason(()=>planPutOps({folders:[],tasks:[],repeats:[]},{draft,choice,folderName:'',today})),'invalid');
  assert.equal(reason(()=>planPutOps({folders:[],tasks:[],repeats:[]},{draft,choice,folderName:'a\nb',today})),'invalid');
  assert.notEqual(reason(()=>planPutOps({folders:[],tasks:[],repeats:[]},{draft:{...draft,steps:[]},choice,folderName:'x',today})),'none','a plan without steps is refused');
  assert.equal(reason(()=>planPutOps({folders:[],tasks:[],repeats:[]},{draft,choice:{...choice,selected:[]},folderName:'x',today})),'invalid');
  assert.equal(reason(()=>planPutOps({folders:[],tasks:[],repeats:[]},{draft,choice:{...choice,selected:['step-old'],past:{'step-old':{action:'omit'}}},folderName:'x',today})),'empty');
  assert.equal(reason(()=>planPutOps({folders:[],tasks:[],repeats:[]},{draft,choice,folderName:'x',today:'2026-13-01'})),'invalid');
});

test('a repeat step chosen as done marks its first day done only when the rule schedules that day; the server accepts it',()=>{
  const weekly:FlowDraft={...draft,steps:[step('step-r',-20,{repeat:{rule:{freq:'daily'},count:5,untilOffset:null}})]};
  const result=planPutOps({folders:[],tasks:[],repeats:[]},{draft:weekly,choice:{anchor:'2026-12-01',selected:['step-r'],past:{'step-r':{action:'done'}}},folderName:'매일',today},stamp);
  assert.deepEqual(result.ops.map(op=>op.kind),['folder.put','repeat.put','occ.put']);
  const {apply}=backend();
  assert.ok(apply(result.ops).every(r=>r.result==='applied'));
  assert.equal(result.doneSkipped,0);
  assert.ok(result.ops.every(op=>op.opId.startsWith('op-')));void newOpId;
});

test('a personal plan with a start date keeps its unscheduled step dateless', () => {
  const steps = [step('step-first', 0), step('step-none', 0, { when: { unit: 'none', offset: 0 } })];
  const { ops } = planPutOps({ folders: [], tasks: [], repeats: [] }, {
    draft: { ...draft, anchor: 'first', steps }, today, folderName: '계획',
    choice: { anchor: today, selected: steps.map(s => s.id), past: {} },
  });
  assert.deepEqual(ops.flatMap(o => o.kind === 'task.put' ? [[o.row.do_unit, o.row.do_date]] : []),
    [['day', today], ['none', null]]);
});
