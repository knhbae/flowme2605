/**
 * 12/1 flow-dates (Codex r5): every date a plan says, made into a Flow on one date and taken on another through the real
 * path (draft.create → flow.publish → import.create; import.anchor for 다시 맞추기; '다른 날' for steps already over), against
 * a reference calculator written apart from the product (flow-dates-ref.fixture: months by the same-day rule, weeks and days
 * as days). Value kinds × the unit each is said in × the phase's unit × dates with month ends, a leap day and a year's end.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import type {PastChoice} from './types';
import {buildPlanView} from '../authoring/plan-view';
import {planToFlowDraft} from '../authoring/to-flow-draft';
import {planPutOps} from './plan-ops';
import {newBatchId,newCmdId,newDeviceId,newFolderId,newOpId} from '../model/ids';
import type {TuOp} from '../model/ops';
import type {TuRepeat,TuTask} from '../model/types';
import {occurrencesBetween} from '../repeat/engine';
import {memoryFlow} from '../server/flow-handler';
import {TuMemoryBackend} from '../server/memory-backend';
import {FROM,PLANS,TO,plus,tableShape,type Expected,type PlanCase} from './flow-dates-ref.fixture';

const author='00000000-0000-4000-8000-000000000001',taker='00000000-0000-4000-8000-000000000002';

/** The Flow made from `c` on `from`, published, ready to take; `take` and `reanchor` run the server's own handler. */
function published(c:PlanCase,from:string,today:string){
  const draft=planToFlowDraft(buildPlanView(c.text,{today:'2000-01-03',anchorDate:from,on:[],picks:{}})).draft;
  const stamp=Date.parse(today+'T03:00:00Z'),db=new TuMemoryBackend([author,taker],()=>stamp),folderId=newFolderId();
  const reply=db.handle(author,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),deviceId:newDeviceId(),
    commands:[{cmdId:newCmdId(),ops:[{kind:'folder.put',id:folderId,opId:newOpId(),at:stamp,row:{title:'작성 폴더',sort_key:'A'}} as TuOp]}]}});
  assert.ok(reply.ok);
  const run=(owner:string,body:Record<string,unknown>)=>memoryFlow(db,owner,{requestId:randomUUID(),epoch:1,...body},stamp);
  const created=run(author,{kind:'draft.create',draft,folderId}),flowId=created.flowId!,versionId=created.versionId!;
  run(author,{kind:'flow.publish',flowId,base:created.flows[0].seq,confirmed:true});
  const take=(anchor:string,past:Record<string,PastChoice>={})=>run(taker,{kind:'import.create',flowId,versionId,folderName:'가져온 계획',today,
    choice:{anchor,selected:draft.steps.map(s=>s.id),past}});
  return {draft,db,run,take};
}
/** What the taker's folder holds: each task (unit, day, due) and each series' days. */
function stored(rows:{tasks:readonly TuTask[];repeats:readonly TuRepeat[]}):Expected[]{
  const tasks=rows.tasks.filter(x=>!x.deleted_at&&!x.parent_id).map((x):Expected=>({title:x.title,kind:'task',unit:x.do_unit as 'day'|'month'|'none',date:x.do_date,due:x.due_date}));
  const repeats=rows.repeats.filter(x=>!x.deleted_at).map((x):Expected=>({title:x.title,kind:'repeat',
    days:occurrencesBetween(x,x.start_date,x.ends.kind==='until'?x.ends.date:plus(x.start_date,800))}));
  return [...tasks,...repeats].sort((a,b)=>a.title.localeCompare(b.title));
}
/** Value kind × unit said × phase unit (phases by unit × 10 items, 6 task timings × 4 dues), each counted once. */
const SHAPES=42;
const sorted=(list:Expected[])=>[...list].sort((a,b)=>a.title.localeCompare(b.title));
/** 계획 만들기 → 내 달력에 넣기 (flow/plan-ops planPutOps, applied by the store): the plan made on `from`, put with `to`. */
function put(c:PlanCase,from:string,to:string,today:string,day?:string){
  const draft=planToFlowDraft(buildPlanView(c.text,{today:'2000-01-03',anchorDate:from,on:[],picks:{}})).draft;
  const stamp=Date.parse(today+'T03:00:00Z'),db=new TuMemoryBackend([taker],()=>stamp);
  const past=day?Object.fromEntries(draft.steps.map(s=>[s.id,{action:'date',day} as PastChoice])):{};
  const {ops}=planPutOps({folders:[],tasks:[],repeats:[]},{draft,choice:{anchor:to,selected:draft.steps.map(s=>s.id),past},folderName:'계획',today},stamp);
  const reply=db.handle(taker,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),deviceId:newDeviceId(),commands:[{cmdId:newCmdId(),ops}]}});
  assert.ok(reply.ok&&reply.value&&'results' in reply.value&&reply.value.results.every(x=>x.result==='applied'));
  return stored(db.flowSnapshot(taker));
}

test('Codex r5 기준 계산: every value a plan says, made on one date and taken on another, is stored as the words give it for that date', ()=>{
  let made=0,checked=0,reanchored=0,moved=0,putted=0;
  // r6: weekday series with 0 or 1 of their days in the span (매주 일, 매주 화·토, 14일마다) must be in the table.
  const few=new Set<string>();
  for(const c of PLANS){
    for(const from of FROM){
      for(const to of TO){
        // 가져오기 (import.create), nothing over yet.
        const f=published(c,from,'2000-01-03');made++;
        f.take(to);
        assert.deepEqual(stored(f.db.flowSnapshot(taker)),sorted(c.expect(to)),c.id+' · '+from+' → '+to);
        checked+=c.expect(to).length;
        for(const x of c.expect(to))if(['정리','산책','청소'].includes(x.title)){const n=x.kind==='repeat'?x.days.length:0;if(n<2)few.add(x.title+' '+n);}
        // 계획 만들기 → 내 달력에 넣기, the same plan put with `to`.
        assert.deepEqual(put(c,from,to,'2000-01-03'),sorted(c.expect(to)),c.id+' · 넣기 '+from+' → '+to);putted++;
        // 다시 맞추기 (import.anchor, 모두 다시 계산): taken on `from`, then moved to `to`.
        const g=published(c,from,'2000-01-03'),first=g.take(from).imports[0];
        g.run(taker,{kind:'import.anchor',importId:first.id,base:first.seq,anchor:to,today:'2000-01-03',all:true});
        assert.deepEqual(stored(g.db.flowSnapshot(taker)),sorted(c.expect(to)),c.id+' · 다시 맞추기 '+from+' → '+to);
        reanchored++;
        // '다른 날': taken on `to` the day after the phase ends, every step already over put on a later day.
        const m=c.moved?.(to);
        if(m){
          const h=published(c,from,m.today);
          const past=Object.fromEntries(h.draft.steps.map(s=>[s.id,{action:'date',day:m.day} as PastChoice]));
          h.take(to,past);
          assert.deepEqual(stored(h.db.flowSnapshot(taker)),sorted(m.expect),c.id+' · 다른 날 '+m.day+' · '+from+' → '+to);
          // 계획 만들기 keeps no due before the day a step moves to (plan-ops, Codex 24e P1); 가져오기 keeps the due as said.
          const putExpect=m.expect.map(x=>x.kind==='task'&&x.due!==null&&x.due<x.date?{...x,due:x.date}:x);
          assert.deepEqual(put(c,from,to,m.today,m.day),sorted(putExpect),c.id+' · 넣기 다른 날 '+m.day+' · '+from+' → '+to);
          moved++;
        }
      }
    }
  }
  // 14 plans × 5 × 5 dates; the shape of the table is in the report (r5).
  assert.equal(made,PLANS.length*FROM.length*TO.length);
  assert.deepEqual([...few].sort(),['산책 0','산책 1','정리 0','정리 1','청소 1']);
  assert.ok(checked>2500&&reanchored===made&&putted===made&&moved===PLANS.filter(p=>p.moved).length*25&&tableShape().size===SHAPES,[checked,reanchored,moved,tableShape().size].join(' '));
});

test('Codex r5 P1: a series with none of its days in its span from the new date goes in as one task with no date, row for row as the text gives there', ()=>{
  const texts=[
    '운동 계획\n기준 날: 시작 날\n10~5일 전 · 준비\n  스트레칭\n    반복: 매주 일',
    '운동 계획\n기준 날: 행사 날\n2~1일 전 · 준비\n  스트레칭\n    반복: 매주 화·토\n    시각: 07:00\n    - 매트 펴기\n    - 물 챙기기',
    '운동 계획\n기준 날: 행사 날\n2~1일 전 · 준비\n  매주 일 정리\n    시각: 19:30',
  ];
  const row=(rows:{tasks:readonly TuTask[];repeats:readonly TuRepeat[]})=>[
    ...rows.tasks.filter(x=>!x.deleted_at).map(x=>[x.title,x.parent_id?'child':'root',x.memo,x.do_unit,x.do_date,x.do_time,x.due_date].join('|')).sort(),
    ...rows.repeats.filter(x=>!x.deleted_at).map(x=>[x.title,x.memo,x.time,x.start_date,JSON.stringify(x.ends),x.checklist.map(c=>c.title).join(',')].join('|')).sort()];
  let empty=0;
  for(const text of texts)for(const from of ['2027-01-31','2028-02-29','2026-12-31'])for(const to of ['2027-02-04','2027-01-31','2028-02-29','2026-12-31','2027-03-01']){
    const direct={text,id:'direct',last:false,expect:()=>[]} as PlanCase;
    const made=published(direct,from,'2000-01-03');made.take(to);
    const own=published(direct,to,'2000-01-03');own.take(to);
    assert.deepEqual(row(made.db.flowSnapshot(taker)),row(own.db.flowSnapshot(taker)),text.split('\n')[3]+' '+from+' → '+to);
    if(!own.db.flowSnapshot(taker).repeats.length)empty++;
  }
  // The Codex case: 1/25 ~ 1/30 has no Sunday.
  const f=published({text:texts[0],id:'codex',last:false,expect:()=>[]},'2027-01-31','2027-01-01');f.take('2027-02-04');
  const s=f.db.flowSnapshot(taker);
  assert.deepEqual([s.repeats.filter(x=>!x.deleted_at).length,s.tasks.map(x=>[x.title,x.do_unit,x.do_date])],[0,[['스트레칭','none',null]]]);
  assert.ok(empty>=10,String(empty));
});
