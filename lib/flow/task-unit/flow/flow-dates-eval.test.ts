/**
 * 12/1 flow-dates: the date problems the 12/1 evaluation (평가 1회차 B, real problems 1·2·4·6) found with its test Flows,
 * each from the plan text the evaluation used (F1 10km 대회, F2 6주 달리기, F4 영유아 검진, F8 이사), as of 12/1.
 * 1. 생후 N개월 counts from the birthday's own day, not the 1st of the month.
 * 2. A birthday Flow's steps already over may move to a later day (the range was 12/1 ~ 11/27 and nothing could be picked).
 * 3. "주 N회" phases in weeks: one item a week, no week shared by two phases, no extra week at the end.
 * 4. 'Flow로 만들기' on a folder keeps the day it counted from and its steps' words.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type {FlowDraft,FlowPublic,TakeChoice} from './types';
import type {FlowImport} from './api';
import {pastDateBounds,resolveFlowSelection,spreadPast} from './projection';
import {planPutOps} from './plan-ops';
import {folderDraft} from './tasks';
import {buildPlanView} from '../authoring/plan-view';
import {planToFlowDraft,type PlanImport} from '../authoring/to-flow-draft';
import {occurrencesBetween} from '../repeat/engine';
import {createImport} from '../server/flow-import';
import {blankRows,type Plan} from '../server/flow-state';
import {TuMemoryBackend} from '../server/memory-backend';
import {validDraft} from '../server/flow-wire';
import {newBatchId,newCmdId,newDeviceId} from '../model/ids';
import type {TuOp} from '../model/ops';
import type {TuRepeatDraft} from '../model/stage3';

const TODAY='2026-12-01',owner='00000000-0000-4000-8000-000000000001',stamp=Date.UTC(2026,11,1,3);

const F1=`10km 대회 8주 준비
기준 날: 대회 날
8~7주 전 · 러닝화와 기본 훈련
  주 3회 30분 달리기
  러닝화 점검
6~4주 전 · 긴 달리기와 접수
  주 3회 달리기
    메모: 그중 하루는 60분 달리기
  대회 참가 신청
3~2주 전 · 마지막 장거리
  가장 긴 달리기 8km 한 번
  대회 코스 확인
1주 전 · 거리 줄이기
  거리 절반으로 줄이기
  배번·기념품 수령
전날 · 짐과 휴식
  짐 싸기
    준비물: 배번, 시계, 젤 2개
  일찍 자기
당일 · 대회
  2시간 전 아침 먹기
  1시간 전 도착
다음 날 · 회복
  가볍게 걷기 20분
  기록 남기기`;
const F2=`6주 달리기 입문
기준 날: 시작하는 날
1~2주차 · 달리기와 걷기
  주 3회 1분 달리기 + 2분 걷기 × 8
    메모: 요일 자유. 하루 쉬고 다음 날. 빠지면 그 회차부터 다시 한다.
3~4주차 · 달리기 늘리기
  주 3회 3분 달리기 + 1분 걷기 × 6
5주차 · 10분씩 달리기
  주 3회 10분 달리기 × 2
6주차 · 20분 달리기
  주 3회 20분 쉬지 않고 달리기
    메모: 끝나면 기록.`;
const F4=`영유아 예방접종·검진
기준 날: 아이 생일
1개월 안에 · 첫 접종과 신고
  1차 접종 2가지
  출생신고
2개월 뒤 · 2개월 접종
  정해진 접종 2~3가지
4개월 뒤 · 4개월 접종
  정해진 접종 2~3가지
6개월 뒤 · 6개월 접종
  정해진 접종 2~3가지
4~6개월 뒤 · 검진
  1차 영유아 검진
12~15개월 뒤 · 추가 접종과 검진
  접종 3가지
  2차 검진
    주의: 9~12개월은 별도 구간. 늦어지면 의사와 상담 후 다음 일정을 다시 잡기.`;
const F8=`이사 4주 / 여행 D-7 / 자격증 2주
기준 날: 이사 날
이사
  4주 전 업체 견적 3곳
  3주 전 계약
  2주 전 버릴 짐 정리·인터넷 이전 신청
  1주 전 관리비 정산 예약
  전날 귀중품 따로
  당일 이사
  2주 안에 전입신고`;

const plan=(text:string,anchorDate:string|null):PlanImport=>planToFlowDraft(buildPlanView(text,{today:TODAY,anchorDate,on:[],picks:{}}));
const taken=(r:PlanImport,anchor:string|null,past:TakeChoice['past']={}):TakeChoice=>({...r.choice,anchor,past});
const placed=(draft:FlowDraft,choice:TakeChoice,today=TODAY)=>resolveFlowSelection(draft,choice,today).steps;
const byDesc=(r:PlanImport,phase:string)=>r.draft.steps.filter(s=>s.description.includes('단계 · '+phase));
const expand=(row:TuRepeatDraft)=>occurrencesBetween({rule:row.rule,start_date:row.start_date,ends:row.ends,stopped_on:null,deleted_at:null},row.start_date,
  row.ends.kind==='until'?row.ends.date:'2028-12-31');
function weeksOf(r:PlanImport,anchor:string){
  const {ops}=planPutOps({folders:[],tasks:[],repeats:[]},{...r,choice:taken(r,anchor),today:TODAY},stamp);
  return ops.filter(o=>o.kind==='repeat.put').map(o=>{const row=(o as Extract<TuOp,{kind:'repeat.put'}>).row;return {title:row.title,days:expand(row)};});
}
function backend(){
  const db=new TuMemoryBackend([owner],()=>stamp);
  const apply=(ops:TuOp[])=>{
    const reply=db.handle(owner,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),deviceId:newDeviceId(),commands:[{cmdId:newCmdId(),ops}]}});
    assert.ok(reply.ok&&reply.value&&'results' in reply.value);
    assert.ok(reply.value.results.every(x=>x.result==='applied'),JSON.stringify(reply.value.results));
  };
  return {db,apply};
}

test('F4 1: 생후 2·4·6개월 land on the birthday\'s day (1/27, 3/27, 5/27), 4~6개월 runs 3/27 ~ 6/26', ()=>{
  const r=plan(F4,'2026-11-27');
  assert.ok(validDraft(r.draft));
  const at=placed(r.draft,r.choice);
  const day=(phase:string)=>at.filter(x=>x.step.description.includes('단계 · '+phase)).map(x=>[x.date,x.dueDate]);
  assert.deepEqual(day('2개월 접종'),[['2027-01-27','2027-02-26']]);
  assert.deepEqual(day('4개월 접종'),[['2027-03-27','2027-04-26']]);
  assert.deepEqual(day('6개월 접종'),[['2027-05-27','2027-06-26']]);
  assert.deepEqual(day('검진'),[['2027-03-27','2027-06-26']]);
  assert.deepEqual(day('추가 접종과 검진'),[['2027-11-27','2028-03-26'],['2027-11-27','2028-03-26']]);
  // The Flow counts months, so another baby's birthday lands on that baby's own day (or the month's last day).
  for(const [birthday,expected] of [['2027-01-31',['2027-03-31','2027-05-31','2027-07-31']],['2026-08-31',['2026-10-31','2026-12-31','2027-02-28']]] as const){
    const other=placed(r.draft,taken(r,birthday),birthday);
    assert.deepEqual(['2개월 접종','4개월 접종','6개월 접종'].map(p=>other.find(x=>x.step.description.includes('단계 · '+p))!.date),[...expected],birthday);
  }
  // Imported (the server's createImport): one-day tasks on those days.
  const flow:FlowPublic={...r.draft,flowId:'flow-f4',versionId:'fver-f4',number:1,publishedAt:'2026-11-30T00:00:00Z'};
  const {db}=backend();
  const s=db.flowSnapshot(owner),p:Plan={rows:blankRows(),removedDrafts:[],from:s.cursor,to:s.cursor,epoch:s.epoch,outcome:{},publication:null};
  createImport(s,p,flow,{choice:r.choice,folderName:'영유아',today:TODAY},new Date(stamp).toISOString());
  const shots=p.rows.tasks.filter(t=>t.title==='정해진 접종 2~3가지'&&!t.parent_id).map(t=>[t.do_unit,t.do_date]);
  assert.deepEqual(shots,[['day','2027-01-27'],['day','2027-03-27'],['day','2027-05-27']]);
});

test('F4 2: a birthday Flow counts forward; open period stays unpast on 12/1 and after due may go to any later day', ()=>{
  const r=plan(F4,'2026-11-27');
  assert.equal(r.draft.anchor,'first');
  // Diag #1: on 2026-12-01, 11/27~12/27 still has due ahead -> not past, keeps original 11/27 start.
  assert.deepEqual(resolveFlowSelection(r.draft,r.choice,TODAY).pastIds,[]);
  // After due (2026-12-28): both steps are past and, counting forward, may move to any later day.
  const AFTER='2026-12-28';
  const past=resolveFlowSelection(r.draft,r.choice,AFTER).pastIds;
  assert.deepEqual(byDesc(r,'첫 접종과 신고').map(s=>s.id),past);
  for(const id of past)assert.deepEqual(pastDateBounds(r.draft,r.choice,id,AFTER),{min:AFTER,max:null});
  const moved=placed(r.draft,taken(r,'2026-11-27',{[past[0]]:{action:'date',day:'2027-01-05'}}),AFTER);
  assert.equal(moved.find(x=>x.step.id===past[0])!.date,'2027-01-05');
  assert.ok(Object.values(spreadPast(r.draft,r.choice,AFTER).past).every(c=>c.action==='today'||c.action==='date'&&c.day!>=AFTER));
  // A birthday Flow published before (saved as counted back from the birthday) is no longer stuck either.
  const old:FlowDraft={...r.draft,anchor:'last'};
  for(const id of past){const b=pastDateBounds(old,r.choice,id,AFTER)!;assert.ok(b.max===null||b.max>=b.min,JSON.stringify(b));}
  // A Flow counted back from a day still ahead (이사 12/24) keeps its cap.
  const f8=plan(F8,'2026-12-24');
  assert.equal(f8.draft.anchor,'last');
  const first=resolveFlowSelection(f8.draft,f8.choice,TODAY).pastIds[0];
  assert.deepEqual(pastDateBounds(f8.draft,f8.choice,first,TODAY),{min:TODAY,max:'2026-12-24'});
  assert.throws(()=>placed(f8.draft,taken(f8,'2026-12-24',{[first]:{action:'date',day:'2026-12-25'}})),/outside/);
});

test('F2 3: 6주 달리기 from a Tuesday has one weekly item each week for six weeks, none shared, none extra', ()=>{
  const r=plan(F2,'2026-12-01');
  for(const anchor of ['2026-12-01','2026-12-06','2026-12-07']){
    const series=weeksOf(r,anchor);
    const all=series.flatMap(x=>x.days).sort();
    assert.equal(new Set(all).size,all.length,anchor+': a week holds two phases: '+all.join(','));
    assert.equal(all.length,6,anchor+': '+all.join(','));
    assert.deepEqual(series.map(x=>x.days.length),[2,2,1,1],anchor);
    for(let i=1;i<all.length;i++)assert.equal(Date.parse(all[i])-Date.parse(all[i-1]),7*86400000,anchor);
  }
  assert.deepEqual(weeksOf(r,'2026-12-01').flatMap(x=>x.days),['2026-11-30','2026-12-07','2026-12-14','2026-12-21','2026-12-28','2027-01-04']);
});

test('F1 3: 8~7주 전 and 6~4주 전 from a Sunday race day take two and three weeks, one after the other', ()=>{
  const r=plan(F1,'2027-01-24');
  const series=weeksOf(r,'2027-01-24');
  assert.deepEqual(series.map(x=>[x.title,x.days]),[
    ['30분 달리기',['2026-11-30','2026-12-07']],
    ['달리기',['2026-12-14','2026-12-21','2026-12-28']],
  ]);
});

test('F1·F4·F8 4: a folder put in from the plan becomes a Flow counted from the same day, with its 준비물 and 주의', ()=>{
  for(const [text,anchorDate,kind] of [[F1,'2027-01-24','last'],[F4,'2026-11-27','first'],[F8,'2026-12-24','last']] as const){
    const r=plan(text,anchorDate);
    assert.equal(r.draft.anchor,kind);
    const {db,apply}=backend();
    const put=planPutOps({folders:[],tasks:[],repeats:[]},{...r,today:TODAY},stamp);
    apply(put.ops);
    const rows=db.flowSnapshot(owner);
    // What 계획 만들기 keeps for the folder (authoring/plan-source planOrigin of the record PlanAuthoring writes).
    const byTitle=new Map<string,{when:FlowDraft['steps'][number]['when'];description:string;completion:string;sourceUrl:string;caution:string}[]>();
    for(const st of r.draft.steps){const list=byTitle.get(st.title)??[];list.push({when:st.when,description:st.description,completion:st.completion,sourceUrl:st.sourceUrl,caution:st.caution});byTitle.set(st.title,list);}
    const made=(folderDraft as (...a:unknown[])=>FlowDraft)(rows,put.folderId,'first',{anchor:r.draft.anchor,date:anchorDate,byTitle});
    assert.equal(made.anchor,kind,anchorDate);
    assert.ok(validDraft(made));
    // Dated the same as the plan from the same day: the steps not yet over keep their timing exactly.
    const over=new Set(resolveFlowSelection(r.draft,r.choice,TODAY).pastIds);
    for(const st of r.draft.steps.filter(s=>!over.has(s.id)&&!s.repeat)){
      const same=made.steps.find(m=>m.title===st.title&&JSON.stringify(m.when)===JSON.stringify(st.when));
      assert.ok(same,anchorDate+' '+st.title+' '+JSON.stringify(st.when)+' not in '+JSON.stringify(made.steps.filter(m=>m.title===st.title).map(m=>m.when)));
    }
    const again=placed(made,{anchor:anchorDate,selected:made.steps.map(s=>s.id),past:{}});
    const want=placed(r.draft,r.choice).filter(x=>!x.wasPast&&!x.step.repeat).map(x=>x.step.title+'@'+x.date).sort();
    // A step already over went in on today, so it counts from there now; the rest match.
    const moved=new Set(r.draft.steps.filter(st=>over.has(st.id)).map(st=>st.title));
    const got=again.filter(x=>!x.wasPast&&!x.step.repeat&&!moved.has(x.step.title)).map(x=>x.step.title+'@'+x.date).sort();
    assert.deepEqual(got,want,anchorDate);
  }
  const f1=plan(F1,'2027-01-24');
  const {db,apply}=backend();
  const put=planPutOps({folders:[],tasks:[],repeats:[]},{...f1,today:TODAY},stamp);apply(put.ops);
  const words=new Map(f1.draft.steps.map(st=>[st.title,[{when:st.when,description:st.description,completion:'',sourceUrl:'',caution:st.caution}]]));
  const made=(folderDraft as (...a:unknown[])=>FlowDraft)(db.flowSnapshot(owner),put.folderId,'first',{anchor:'last',date:'2027-01-24',byTitle:words});
  assert.match(made.steps.find(s=>s.title==='짐 싸기')!.description,/준비물: 배번, 시계, 젤 2개/);
  const f4=plan(F4,'2026-11-27');
  const b=backend();
  const put4=planPutOps({folders:[],tasks:[],repeats:[]},{...f4,today:TODAY},stamp);b.apply(put4.ops);
  const words4=new Map<string,{when:FlowDraft['steps'][number]['when'];description:string;completion:string;sourceUrl:string;caution:string}[]>();
  for(const st of f4.draft.steps){const l=words4.get(st.title)??[];l.push({when:st.when,description:st.description,completion:'',sourceUrl:'',caution:st.caution});words4.set(st.title,l);}
  const made4=(folderDraft as (...a:unknown[])=>FlowDraft)(b.db.flowSnapshot(owner),put4.folderId,'first',{anchor:'first',date:'2026-11-27',byTitle:words4});
  assert.match(made4.steps.find(s=>s.title==='2차 검진')!.caution,/9~12개월은 별도 구간/);
  assert.deepEqual(made4.steps.filter(s=>s.title==='정해진 접종 2~3가지').map(s=>s.when),[{unit:'monthday',offset:2},{unit:'monthday',offset:4},{unit:'monthday',offset:6}]);
  // Without an origin (another device, a folder made by hand) the task memos stay private: no words go in.
  const bare=folderDraft(b.db.flowSnapshot(owner),put4.folderId,'first');
  assert.ok(bare.steps.every(s=>!s.description&&!s.caution));
});

test('F8 4: a folder taken from a Flow becomes a Flow counted from the Flow\'s own day, with its steps\' words', ()=>{
  const r=plan(F8,'2026-12-24');
  const flow:FlowPublic={...r.draft,steps:r.draft.steps.map(s=>s.title==='계약'?{...s,caution:'계약금 영수증 챙기기'}:s),flowId:'flow-f8',versionId:'fver-f8',number:1,publishedAt:'2026-11-30T00:00:00Z'};
  const {db,apply}=backend();
  const s=db.flowSnapshot(owner),p:Plan={rows:blankRows(),removedDrafts:[],from:s.cursor,to:s.cursor,epoch:s.epoch,outcome:{},publication:null};
  createImport(s,p,flow,{choice:r.choice,folderName:'이사',today:TODAY},new Date(stamp).toISOString());
  const imp=p.rows.imports[0];
  const tasks=p.rows.tasks.filter(t=>!t.parent_id);
  const folderId=tasks[0].folder_id!;
  // The rows as the client sees them, and the import as FlowState lists it.
  apply([{kind:'folder.put',id:folderId,opId:'op-f',at:stamp,row:{title:'이사',sort_key:'a'}},...tasks.map(t=>({kind:'task.put' as const,id:t.id,opId:'op-'+t.id,at:stamp,
    row:{title:t.title,memo:t.memo,folder_id:folderId,parent_id:null,do_unit:t.do_unit,do_date:t.do_date,do_time:t.do_time,due_date:t.due_date,sort_key:t.sort_key}}))]);
  const item:FlowImport={id:imp.id,folderId,flowId:flow.flowId,versionId:flow.versionId,anchor:imp.anchor_date,pausedAt:null,pushChoice:null,seq:1,undone:false,canRepeat:false,flow,
    items:imp.items.map(i=>({id:i.id,kind:i.kind,stepId:i.stepId,createdSeq:1}))};
  const {importOrigin}=require('./tasks') as {importOrigin?:(imports:FlowImport[],folderId:string)=>unknown};
  assert.ok(importOrigin,'importOrigin');
  const made=(folderDraft as (...a:unknown[])=>FlowDraft)(db.flowSnapshot(owner),folderId,'first',importOrigin([item],folderId));
  assert.equal(made.anchor,'last');
  assert.equal(made.steps.find(x=>x.title==='계약')!.caution,'계약금 영수증 챙기기');
  assert.deepEqual(made.steps.filter(x=>x.title!=='업체 견적 3곳'&&x.when.unit!=='none').map(x=>x.when.offset),[-21,-14,-7,-1,0]);
});

test('F4+F8 5: two Flows fallen behind by 12/8 each point at their own first step already over', ()=>{
  const {upcomingFlows}=require('../../../../components/flow/task-unit/flows/run-model') as typeof import('../../../../components/flow/task-unit/flows/run-model');
  const {db}=backend();
  const s=db.flowSnapshot(owner),p:Plan={rows:blankRows(),removedDrafts:[],from:s.cursor,to:s.cursor,epoch:s.epoch,outcome:{},publication:null};
  for(const [id,text,anchor,name] of [['f4',F4,'2026-11-27','수아 F4'],['f8',F8,'2026-12-24','수아 F8']] as const){
    const r=plan(text,anchor);
    const flow:FlowPublic={...r.draft,flowId:'flow-'+id,versionId:'fver-'+id,number:1,publishedAt:'2026-11-30T00:00:00Z'};
    createImport(s,p,flow,{choice:r.choice,folderName:name,today:TODAY},new Date(stamp).toISOString());
  }
  const rows=upcomingFlows(p.rows.folders,p.rows.tasks,p.rows.repeats,[],'2026-12-08',new Set());
  assert.deepEqual(rows.map(x=>[x.folderTitle,x.title,x.day,x.late??false,x.due??null]),[
    ['수아 F4','1차 접종 2가지','2026-11-27',true,'2026-12-27'],
    ['수아 F8','업체 견적 3곳','2026-12-01',true,null],
  ]);
  // Before F8 starts (11/30): F4 (started 11/27, open until 12/27) is past its start, F8 (12/01) is coming up.
  assert.deepEqual(upcomingFlows(p.rows.folders,p.rows.tasks,p.rows.repeats,[],'2026-11-30',new Set()).map(x=>[x.folderTitle,x.day,x.late??false]),[
    ['수아 F4','2026-11-27',true],['수아 F8','2026-12-01',false],
  ]);
  // Before F4 starts (11/26): F4 is coming up, not late.
  assert.deepEqual(upcomingFlows(p.rows.folders,p.rows.tasks,p.rows.repeats,[],'2026-11-26',new Set()).map(x=>[x.folderTitle,x.day,x.late??false]),[
    ['수아 F4','2026-11-27',false],
  ]);
});

test('4: the record 계획 만들기 keeps for a folder says how it counts; one kept before says nothing', ()=>{
  const {planOrigin,isPlanSource}=require('../authoring/plan-source') as typeof import('../authoring/plan-source');
  const r=plan(F4,'2026-11-27');
  const base={v:1 as const,folderId:'folder-x',text:F4,anchorDate:'2026-11-27',on:[],picks:{},from:null,cat:null,left:'',titles:r.draft.steps.map(s=>s.title),at:1};
  const kept={...base,anchor:r.draft.anchor,steps:r.draft.steps.map(s=>({when:s.when,description:s.description,completion:s.completion,sourceUrl:s.sourceUrl,caution:s.caution}))};
  assert.ok(isPlanSource(base)&&isPlanSource(kept));
  assert.equal(isPlanSource({...kept,steps:[{when:{unit:'year',offset:1},description:'',completion:'',sourceUrl:'',caution:''}]}),false);
  assert.equal(planOrigin(base),null);
  const origin=planOrigin(kept)!;
  assert.deepEqual([origin.anchor,origin.date],['first','2026-11-27']);
  assert.deepEqual(origin.byTitle!.get('정해진 접종 2~3가지')!.map(s=>s.when),[{unit:'monthday',offset:2},{unit:'monthday',offset:4},{unit:'monthday',offset:6}]);
});

test('Codex review P1: F4 taken with another birthday keeps each month step\'s due on that birthday\'s day', ()=>{
  const r=plan(F4,'2026-11-27');
  const months=r.draft.steps.filter(s=>s.when.unit==='monthday');
  assert.deepEqual(months.map(s=>[s.when.offset,s.dueOffset]),[[0,{months:1,days:0}],[0,{months:1,days:0}],[2,{months:3,days:-1}],[4,{months:5,days:-1}],[6,{months:7,days:-1}],[4,{months:7,days:-1}],[12,{months:16,days:-1}],[12,{months:16,days:-1}]]);
  const spans=(birthday:string)=>placed(r.draft,taken(r,birthday),birthday).filter(x=>x.step.when.unit==='monthday').map(x=>x.date+'~'+x.dueDate);
  assert.deepEqual(spans('2027-01-31'),['2027-01-31~2027-02-28','2027-01-31~2027-02-28','2027-03-31~2027-04-29','2027-05-31~2027-06-29','2027-07-31~2027-08-30','2027-05-31~2027-08-30',
    '2028-01-31~2028-05-30','2028-01-31~2028-05-30']);
  assert.deepEqual(spans('2026-11-27').slice(0,6),['2026-11-27~2026-12-27','2026-11-27~2026-12-27','2027-01-27~2027-02-26','2027-03-27~2027-04-26','2027-05-27~2027-06-26','2027-03-27~2027-06-26']);
  // Stored by the server's createImport and made into a Flow again from that folder: still months, still the same days.
  const flow:FlowPublic={...r.draft,flowId:'flow-f4',versionId:'fver-f4',number:1,publishedAt:'2026-11-30T00:00:00Z'};
  const {db,apply}=backend();
  const s=db.flowSnapshot(owner),p:Plan={rows:blankRows(),removedDrafts:[],from:s.cursor,to:s.cursor,epoch:s.epoch,outcome:{},publication:null};
  createImport(s,p,flow,{choice:taken(r,'2027-01-31'),folderName:'영유아',today:TODAY},new Date(stamp).toISOString());
  const tops=p.rows.tasks.filter(t=>!t.parent_id);
  assert.deepEqual(tops.filter(t=>t.title==='정해진 접종 2~3가지').map(t=>[t.do_date,t.due_date]),[['2027-03-31','2027-04-29'],['2027-05-31','2027-06-29'],['2027-07-31','2027-08-30']]);
  const folderId=tops[0].folder_id!;
  apply([{kind:'folder.put',id:folderId,opId:'op-f',at:stamp,row:{title:'영유아',sort_key:'a'}},...tops.map(t=>({kind:'task.put' as const,id:t.id,opId:'op-'+t.id,at:stamp,
    row:{title:t.title,memo:t.memo,folder_id:folderId,parent_id:null,do_unit:t.do_unit,do_date:t.do_date,do_time:t.do_time,due_date:t.due_date,sort_key:t.sort_key}}))]);
  const imp=p.rows.imports[0];
  const item:FlowImport={id:imp.id,folderId,flowId:flow.flowId,versionId:flow.versionId,anchor:imp.anchor_date,pausedAt:null,pushChoice:null,seq:1,undone:false,canRepeat:false,flow,
    items:imp.items.map(i=>({id:i.id,kind:i.kind,stepId:i.stepId,createdSeq:1}))};
  const {importOrigin}=require('./tasks') as typeof import('./tasks');
  const made=folderDraft(db.flowSnapshot(owner),folderId,'first',importOrigin([item],folderId));
  assert.ok(validDraft(made));
  assert.deepEqual(made.steps.map(x=>x.when.unit==='monthday'?[x.when.offset,x.dueOffset]:x.when),months.map(s=>[s.when.offset,s.dueOffset]));
});

test('Codex review P2: F2 put in and made into a Flow again keeps its weekly phases weekly, taken from any day', ()=>{
  const r=plan(F2,'2026-12-01');
  const {db,apply}=backend();
  const put=planPutOps({folders:[],tasks:[],repeats:[]},{...r,today:TODAY},stamp);apply(put.ops);
  const rows=db.flowSnapshot(owner);
  for(const made of [folderDraft(rows,put.folderId,'first'),
    (folderDraft as (...a:unknown[])=>FlowDraft)(rows,put.folderId,'first',{anchor:'first',date:'2026-12-01',byTitle:new Map(r.draft.steps.map(st=>[st.title,[{when:st.when,description:'',completion:'',sourceUrl:'',caution:''}]]))})]){
    assert.ok(validDraft(made));
    assert.deepEqual(made.steps.map(x=>[x.when.unit,x.repeat?.count]),[['week',2],['week',2],['week',1],['week',1]]);
    const choice=(anchor:string):TakeChoice=>({anchor,selected:made.steps.map(x=>x.id),past:{}});
    assert.deepEqual(resolveFlowSelection(made,choice('2026-12-01'),TODAY).pastIds,[]);
    for(const anchor of ['2026-12-01','2026-12-07','2026-12-08']){
      const {ops}=planPutOps({folders:[],tasks:[],repeats:[]},{draft:made,choice:choice(anchor),folderName:'다시',today:TODAY},stamp);
      const all=ops.filter(o=>o.kind==='repeat.put').flatMap(o=>expand((o as Extract<TuOp,{kind:'repeat.put'}>).row)).sort();
      assert.equal(new Set(all).size,6,anchor+': '+all.join(','));
      assert.equal(all.length,6,anchor+': '+all.join(','));
    }
  }
});

/** Every step of `r` taken with `anchor`, as start ~ due (and last repeat day): what the Flow stores for that date. */
function stored(draft:FlowDraft,anchor:string){
  const {ops}=planPutOps({folders:[],tasks:[],repeats:[]},{draft,choice:{anchor,selected:draft.steps.map(s=>s.id),past:{}},folderName:'x',today:'2000-01-03'},stamp);
  return ops.flatMap(o=>o.kind==='task.put'&&!o.row.parent_id?[o.row.title+' '+o.row.do_unit+' '+o.row.do_date+'~'+o.row.due_date]
    :o.kind==='repeat.put'?[o.row.title+' 반복 '+o.row.start_date+'~'+(o.row.ends.kind==='until'?o.row.ends.date:JSON.stringify(o.row.ends))]:[]);
}

test('Codex r3 원칙: F4 made from 11/27 and taken with 1/31, 8/31 or 2/29 stores what the text gives for that birthday, every step', ()=>{
  const r=plan(F4,'2026-11-27');
  const flow:FlowPublic={...r.draft,flowId:'flow-f4',versionId:'fver-f4',number:1,publishedAt:'2026-11-30T00:00:00Z'};
  for(const birthday of ['2027-01-31','2026-08-31','2028-02-29','2027-02-28','2026-12-30']){
    const own=plan(F4,birthday);
    assert.deepEqual(stored(r.draft,birthday),stored(own.draft,birthday),birthday);
    // The server's import, nothing over yet (today = the birthday): starts and dues as the text gives them.
    const {db}=backend();
    const s=db.flowSnapshot(owner),p:Plan={rows:blankRows(),removedDrafts:[],from:s.cursor,to:s.cursor,epoch:s.epoch,outcome:{},publication:null};
    createImport(s,p,flow,{choice:taken(r,birthday),folderName:'영유아',today:birthday},new Date(stamp).toISOString());
    const want=resolveFlowSelection(own.draft,taken(own,birthday),birthday).steps.map(x=>x.step.title+' '+x.date+'~'+x.dueDate);
    assert.deepEqual(p.rows.tasks.filter(t=>!t.parent_id).map(t=>t.title+' '+t.do_date+'~'+t.due_date),want,birthday);
  }
  // The two 1개월 안에 steps in particular (Codex r3: 3/2 instead of 2/28).
  assert.deepEqual(resolveFlowSelection(r.draft,taken(r,'2027-01-31'),'2027-01-31').steps.slice(0,2).map(x=>x.dueDate),['2027-02-28','2027-02-28']);
});

test('Codex r3 원칙: every catalog plan made from one date and taken with another (same weekday) stores what its text gives for that date', ()=>{
  const catalog=require('../authoring/catalog-v62.json') as {id:string;text:string}[];
  const pairs=[['2026-11-27','2027-12-31'],['2026-11-27','2028-03-31'],['2027-01-29','2027-04-30'],['2026-11-30','2028-02-28']] as const;
  let checked=0,monthly=0;
  for(const item of catalog){
    for(const [from,to] of pairs){
      const view=buildPlanView(item.text,{today:'2000-01-03',anchorDate:from,on:[],picks:{}});
      if(view.kind!=='date'&&view.kind!=='repeat')continue;
      if(view.phases.some(p=>p.ownDate))continue; // a phase on its own calendar day (12월 14일) is not counted from the plan's date
      const a=planToFlowDraft(view),b=plan2(item.text,to);
      assert.deepEqual(stored(a.draft,to),stored(b.draft,to),item.id+' '+from+' → '+to);
      checked++;if(a.draft.steps.some(s=>s.when.unit==='monthday'||typeof s.dueOffset==='object'||typeof s.repeat?.untilOffset==='object'||s.when.unit==='month'))monthly++;
    }
  }
  assert.ok(checked>100&&monthly>10,checked+' / '+monthly);
});
function plan2(text:string,anchorDate:string){return planToFlowDraft(buildPlanView(text,{today:'2000-01-03',anchorDate,on:[],picks:{}}));}

test('Codex r4 표: start (일·주·개월) × length (일·주·개월) × dates — no months: as 5f3289dd stored; months: as the text gives for the new date', ()=>{
  const {TABLE,PAIRS,tableAll,tableDraft,tableStored}=require('./flow-dates-table.fixture') as typeof import('./flow-dates-table.fixture');
  const base=require('./flow-dates-table.base.json') as Record<string,Record<string,string[]>>;
  // Nothing said in months: exactly what 5f3289dd (before 12/1) stored, for every date pair.
  assert.deepEqual(tableAll(TABLE.filter(c=>!c.months)),base);
  assert.deepEqual(Object.keys(base).length,TABLE.filter(c=>!c.months).length);
  // Something said in months: what the text itself gives when written for the new date (start and length each in its own unit).
  for(const c of TABLE.filter(x=>x.months))for(const [from,to] of PAIRS)
    assert.deepEqual(tableStored(tableDraft(c.text,from),to),tableStored(tableDraft(c.text,to),to),c.id+' '+from+' → '+to);
  // Codex r4: 2개월 전부터 3주 from 11/15, taken with 5/15 → 3/15 ~ 4/4 (the 3 weeks stay 21 days).
  const spring=TABLE.find(c=>c.id.startsWith('m×w 전'))!;
  assert.deepEqual(tableStored(tableDraft(spring.text,'2026-11-15'),'2027-05-15'),['장소 확인 day 2027-03-15~2027-04-04','스트레칭 반복 2027-03-15~2027-04-04']);
});
