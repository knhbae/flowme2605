/**
 * A public Flow's repeat step whose first day is over (개발-C found the same clamp in 계획 만들기, 11/24). Moving it to 오늘
 * or a picked day used to cut its end to that day, so a series that had already ended became a single day, and none when
 * the day was not in its rule (매주 안에 on a Tuesday, 월·수·금 on a Tuesday). Every path in flow-import that moves a
 * repeat is checked with the product's repeat engine: the first import (오늘로, 날짜 고르기, 했어요), the first date after an
 * undated import, a later date change, and pushing later steps along (import.move, 뒤로 모두).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {addDays,daysBetween,startOfWeek} from '../compute/dates';
import type {FlowDraft,FlowStep,PastChoice} from '../flow/types';
import {movedSeries} from '../flow/moved-series';
import {newBatchId,newCmdId,newDeviceId,newFolderId,newOpId} from '../model/ids';
import type {TuOp} from '../model/ops';
import type {TuRepeat,TuRepeatRule} from '../model/stage3';
import {occurrencesBetween} from '../repeat/engine';
import {memoryFlow} from './flow-handler';
import {TuMemoryBackend} from './memory-backend';

const author='00000000-0000-4000-8000-000000000001',taker='00000000-0000-4000-8000-000000000002';
// Monday through Sunday, and a later Friday.
const TODAYS=['2026-11-23','2026-11-24','2026-11-25','2026-11-26','2026-11-27','2026-11-28','2026-11-29','2027-01-15'];
const RULES:[string,TuRepeatRule][]=[['매주 안에',{freq:'weekly',period_only:true}],['월·수·금',{freq:'weekly',weekdays:[1,3,5]}],
  ['화·목',{freq:'weekly',weekdays:[2,4]}],['2일마다',{freq:'daily',interval:2}],['매일',{freq:'daily'}],['매달 안에',{freq:'monthly',period_only:true}]];

const step=(id:string,unit:FlowStep['when']['unit'],offset:number,repeat:FlowStep['repeat']=null):FlowStep=>({id,title:id,description:'',completion:'',
  sourceUrl:'',caution:'',when:{unit,offset},time:null,dueOffset:null,subchecks:[],repeat});
/** 시작하는 날 plan: two- and six-week series from the start, a weekly one by weeks, and a plain task. */
function startPlan():FlowDraft{
  const steps=[step('task-0','day',0)];
  for(const [n,[,rule]] of RULES.entries()){
    steps.push(step('two-'+n,'day',0,{rule,untilOffset:13,count:null}),step('six-'+n,'day',3,{rule,untilOffset:44,count:null}));
  }
  steps.push(step('weeks','week',1,{rule:{freq:'weekly',period_only:true},untilOffset:27,count:null}),step('count','day',2,{rule:{freq:'weekly',weekdays:[2]},untilOffset:null,count:3}));
  return {title:'반복 계획',summary:'',authorLabel:'',source:{kind:'mine',label:'',url:''},anchor:'first',steps};
}
/** 정해진 날 plan: three weeks before the date up to the day before it, and one that runs past the date. */
function datePlan():FlowDraft{
  const steps=[step('exam','day',0)];
  for(const [n,[,rule]] of RULES.entries())steps.push(step('before-'+n,'day',-21,{rule,untilOffset:-1,count:null}),step('after-'+n,'day',-10,{rule,untilOffset:6,count:null}));
  return {title:'시험 준비',summary:'',authorLabel:'',source:{kind:'mine',label:'',url:''},anchor:'last',steps};
}

function fixture(definition:FlowDraft,today:string){
  const stamp=Date.parse(today+'T03:00:00Z'),db=new TuMemoryBackend([author,taker],()=>stamp),folderId=newFolderId();
  const op=(owner:string,o:TuOp)=>{
    const reply=db.handle(owner,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),deviceId:newDeviceId(),commands:[{cmdId:newCmdId(),ops:[o]}]}});
    assert.ok(reply.ok&&reply.value&&'results' in reply.value);return reply.value.results[0];
  };
  assert.equal(op(author,{kind:'folder.put',id:folderId,opId:newOpId(),at:stamp,row:{title:'작성 폴더',sort_key:'A'}}).result,'applied');
  const run=(owner:string,body:Record<string,unknown>)=>memoryFlow(db,owner,{requestId:randomUUID(),epoch:1,...body},stamp);
  const created=run(author,{kind:'draft.create',draft:definition,folderId}),flowId=created.flowId!,versionId=created.versionId!;
  run(author,{kind:'flow.publish',flowId,base:created.flows[0].seq,confirmed:true});
  const take=(anchor:string|null,past:Record<string,PastChoice>={})=>run(taker,{kind:'import.create',flowId,versionId,folderName:'가져온 계획',today,
    choice:{anchor,selected:definition.steps.map(s=>s.id),past}});
  return {db,run,take,rows:()=>db.flowSnapshot(taker)};
}

const live=(rows:{repeats:readonly TuRepeat[]})=>rows.repeats.filter(r=>!r.deleted_at);
const byStep=(rows:ReturnType<ReturnType<typeof fixture>['rows']>)=>{
  const items=rows.imports[0].items,out=new Map<string,TuRepeat>();
  for(const r of live(rows)){const m=items.find(m=>m.id===r.id);if(m)out.set(m.stepId,r);}
  return out;
};
function days(r:TuRepeat){
  const until=r.ends.kind==='until'?r.ends.date:addDays(r.start_date,800);
  return occurrencesBetween({rule:r.rule,start_date:r.start_date,ends:r.ends,stopped_on:null,deleted_at:null},r.start_date,until);
}
/** The first day that counts for a series put on `day`: the week or month holding it for 매주/매달 안에. */
const periodOf=(rule:TuRepeatRule,day:string)=>rule.period_only?(rule.freq==='monthly'?day.slice(0,8)+'01':startOfWeek(day)):day;

/** A moved series: at least one day from the picked one, its own rule, its length (no longer than the date for 정해진 날). */
function checkMoved(label:string,r:TuRepeat,s:FlowStep,anchor:string,day:string,flowAnchor:'first'|'last'){
  const got=days(r);
  assert.ok(got.length>=1,label+': no day at all '+JSON.stringify({start:r.start_date,ends:r.ends,rule:r.rule}));
  assert.ok(got[0]>=periodOf(r.rule,day),label+': first day '+got[0]+' before '+day);
  assert.deepEqual(r.rule,s.repeat!.rule,label+': rule');
  if(r.ends.kind!=='until')return;
  const original=s.when.unit==='week'?addDays(startOfWeek(anchor),s.when.offset*7):addDays(anchor,s.when.offset);
  const length=daysBetween(original,addDays(anchor,s.repeat!.untilOffset!));
  const span=daysBetween(r.start_date,r.ends.date),stretched=r.ends.date===got[0];
  if(flowAnchor==='first')assert.ok(span===length||stretched&&span>length,label+': length '+span+' vs '+length);
  else{
    const cap=addDays(anchor,Math.max(0,s.repeat!.untilOffset!));
    assert.ok(span<=length||stretched,label+': longer than its own length');
    assert.ok(r.ends.date<=cap||stretched,label+': past the date '+r.ends.date+' > '+cap);
  }
}

test('import.create: every repeat kind put on 오늘 or a picked day keeps days, its rule and its length, on each day of the week',()=>{
  let checked=0;
  for(const today of TODAYS){
    for(const [plan,anchors] of [[startPlan(),[addDays(today,-50),addDays(today,-10),addDays(today,-2)]],[datePlan(),[addDays(today,10),addDays(today,3),addDays(today,-2)]]] as const){
      for(const anchor of anchors){
        const limit=plan.anchor==='last'?anchor:null;
        const picks:{label:string;day:(id:string)=>PastChoice}[]=[{label:'오늘로',day:()=>({action:'today'})}];
        for(const k of [1,2,3,9]){const d=addDays(today,k);if(!limit||d<=limit)picks.push({label:'+'+k,day:()=>({action:'date',day:d})});}
        for(const pick of picks){
          const f=fixture(plan,today),past=Object.fromEntries(plan.steps.map(s=>[s.id,pick.day(s.id)]));
          const outcome=f.take(anchor,past),rows=f.rows(),steps=byStep(rows);
          assert.ok(outcome.importId);
          for(const s of plan.steps.filter(s=>s.repeat)){
            const r=steps.get(s.id),label=[today,plan.anchor,anchor,pick.label,s.id].join(' ');
            assert.ok(r,label+': stored');
            const original=s.when.unit==='week'?addDays(startOfWeek(anchor),s.when.offset*7):addDays(anchor,s.when.offset);
            const end=s.when.unit==='week'?addDays(original,6):original;
            if(end>=today){assert.equal(r.start_date,original,label+': a step not over stays');continue;}
            const day=pick.label==='오늘로'?today:(past[s.id].day!);
            checkMoved(label,r,s,anchor,day,plan.anchor);checked++;
          }
        }
      }
    }
  }
  assert.ok(checked>1000,String(checked));
});

test('import.create 했어요: the first day is done where it was, and the series is not moved',()=>{
  const today='2026-11-24',plan=startPlan(),f=fixture(plan,today),anchor=addDays(today,-50);
  f.take(anchor,Object.fromEntries(plan.steps.map(s=>[s.id,{action:'done'} as PastChoice])));
  const rows=f.rows(),steps=byStep(rows);
  for(const s of plan.steps.filter(s=>s.repeat)){
    const r=steps.get(s.id)!;
    const original=s.when.unit==='week'?addDays(startOfWeek(anchor),s.when.offset*7):addDays(anchor,s.when.offset);
    assert.equal(r.start_date,original,s.id);
    assert.equal(rows.occurrences.filter(o=>o.repeat_id===r.id&&o.status==='done').length,1,s.id);
  }
});

test('Codex repro shape: a 매주 안에 two-week series from 10/5, put on 오늘 on Tuesday 11/24, runs the weeks of 11/23 and 11/30',()=>{
  const plan:FlowDraft={...startPlan(),steps:[step('walk','day',0,{rule:{freq:'weekly',period_only:true},untilOffset:13,count:null})]};
  const f=fixture(plan,'2026-11-24');f.take('2026-10-05');
  const r=live(f.rows())[0];
  assert.deepEqual([r.start_date,r.ends],['2026-11-23',{kind:'until',date:'2026-12-06'}]);
  assert.deepEqual(days(r),['2026-11-23','2026-11-30']);
  const mwf:FlowDraft={...plan,steps:[step('run','day',0,{rule:{freq:'weekly',weekdays:[1,3,5]},untilOffset:13,count:null})]};
  const g=fixture(mwf,'2026-11-24');g.take('2026-10-05');
  assert.deepEqual(days(live(g.rows())[0]).slice(0,2),['2026-11-25','2026-11-27'],'월·수·금 on a Tuesday starts Wednesday');
});

test('import.anchor: the first date after an undated import, and a later date change, keep days for moved repeats',()=>{
  for(const today of TODAYS){
    for(const plan of [startPlan(),datePlan()]){
      const anchor=plan.anchor==='first'?addDays(today,-50):addDays(today,3);
      // Undated first: repeats wait as undated tasks, then the date makes them repeats (the promote path).
      const f=fixture(plan,today),i=f.take(null).imports[0];
      f.run(taker,{kind:'import.anchor',importId:i.id,base:i.seq,anchor,today,past:{}});
      let steps=byStep(f.rows());
      for(const s of plan.steps.filter(s=>s.repeat)){
        const r=steps.get(s.id),label=[today,plan.anchor,'undated→'+anchor,s.id].join(' ');
        assert.ok(r,label+': promoted');
        const original=s.when.unit==='week'?addDays(startOfWeek(anchor),s.when.offset*7):addDays(anchor,s.when.offset);
        if((s.when.unit==='week'?addDays(original,6):original)>=today)continue;
        checkMoved(label,r,s,anchor,today,plan.anchor);
      }
      // Dated, then the date moves earlier so the repeats are over (the plain anchor path).
      const later=plan.anchor==='first'?addDays(today,7):addDays(today,40);
      const g=fixture(plan,today),j=g.take(later).imports[0];
      g.run(taker,{kind:'import.anchor',importId:j.id,base:j.seq,anchor,today});
      steps=byStep(g.rows());
      for(const s of plan.steps.filter(s=>s.repeat)){
        const r=steps.get(s.id)!,label=[today,plan.anchor,later+'→'+anchor,s.id].join(' ');
        const original=s.when.unit==='week'?addDays(startOfWeek(anchor),s.when.offset*7):addDays(anchor,s.when.offset);
        if((s.when.unit==='week'?addDays(original,6):original)>=today){assert.equal(r.start_date,original,label);continue;}
        checkMoved(label,r,s,anchor,today,plan.anchor);
      }
    }
  }
});

test('import.move 뒤로 모두: a later repeat moves with its end, so it keeps its length and its days',()=>{
  for(const today of TODAYS){
    const plan:FlowDraft={...startPlan(),steps:[step('task-0','day',0),...RULES.map(([,rule],n)=>step('r-'+n,'day',7,{rule,untilOffset:13,count:null}))]};
    const f=fixture(plan,today),anchor=today,i=f.take(anchor).imports[0];
    const task=f.rows().tasks.find(t=>t.title==='task-0')!;
    f.run(taker,{kind:'import.move',importId:i.id,base:i.seq,taskId:task.id,day:addDays(today,30),today,push:'all',remember:false});
    const steps=byStep(f.rows());
    for(const s of plan.steps.filter(s=>s.repeat)){
      const r=steps.get(s.id)!,label=[today,'move +30',s.id].join(' ');
      checkMoved(label,r,s,anchor,addDays(today,37),'first');
    }
  }
  // 정해진 날: pushed to the date, a series that ran past it keeps its end there or later, never fewer than one day.
  const today='2026-11-24',plan:FlowDraft={...datePlan(),steps:[step('a','day',-20),...RULES.map(([,rule],n)=>step('r-'+n,'day',-14,{rule,untilOffset:-8,count:null})),step('exam','day',0)]};
  const f=fixture(plan,today),anchor=addDays(today,30),i=f.take(anchor).imports[0];
  const task=f.rows().tasks.find(t=>t.title==='a')!;
  f.run(taker,{kind:'import.move',importId:i.id,base:i.seq,taskId:task.id,day:addDays(task.do_date!,20),today,push:'all',remember:false});
  for(const [id,r] of byStep(f.rows())){
    const got=days(r);
    assert.ok(got.length>=1,id+' '+JSON.stringify([r.start_date,r.ends]));
    assert.ok(r.ends.kind==='until'&&(r.ends.date<=anchor||r.ends.date===got[0]),id+' stays within the date');
  }
});

test('movedSeries (shared with 계획 만들기): start, end and first day',()=>{
  // 매주 안에, ended long ago, put on Tuesday: the week holding it, same length.
  assert.deepEqual(movedSeries({freq:'weekly',period_only:true},'2026-10-05','2026-10-18','2026-11-24',null),{start:'2026-11-23',end:'2026-12-06',first:'2026-11-23'});
  // 화요일만, one day long, put on a Wednesday: stretched to the first Tuesday.
  assert.deepEqual(movedSeries({freq:'weekly',weekdays:[2]},'2026-10-06','2026-10-06','2026-11-25',null),{start:'2026-11-25',end:'2026-12-01',first:'2026-12-01'});
  // Counted back from a date: not past the date, or past its own end when that was later.
  assert.equal(movedSeries({freq:'daily'},'2026-11-01','2026-11-20','2026-11-24','2026-11-30').end,'2026-11-30');
  assert.equal(movedSeries({freq:'daily'},'2026-11-01','2026-11-20','2026-11-24',null).end,'2026-12-13');
  assert.deepEqual(movedSeries({freq:'monthly',period_only:true},'2026-09-01','2026-09-30','2026-11-24',null),{start:'2026-11-01',end:'2026-11-30',first:'2026-11-01'});
  assert.deepEqual(movedSeries({freq:'daily',interval:2},'2026-10-01','2026-10-10','2026-11-24',null).end,'2026-12-03');
  assert.equal(movedSeries({freq:'daily'},'2026-10-01',null,'2026-11-24',null).end,null);
});
