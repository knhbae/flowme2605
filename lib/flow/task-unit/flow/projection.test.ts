import test from 'node:test';
import assert from 'node:assert/strict';
import {publicCalendarSource,publicMemo,pastDateBounds,resolveFlowSelection,spreadPast,stepDate} from './projection';
import {folderDraft} from './tasks';
import {decide} from '../model/conflict';
import {newFolderId,newTaskId} from '../model/ids';
import {buildPublicCalendar} from '../export/calendar';
import type {FlowPublic,FlowStep,TakeChoice} from './types';

function step(id:string,offset:number,unit:FlowStep['when']['unit']='day'):FlowStep{return {
  id,title:id,description:'공개 설명',caution:'안내',completion:'마친 표시',sourceUrl:'',when:{unit,offset},time:null,
  dueOffset:null,repeat:null,subchecks:[{id:'sub',title:'하위 확인'}],
};}
const flow:FlowPublic={flowId:'flow-demo',versionId:'version-demo',number:1,publishedAt:'2024-01-01T00:00:00Z',
  title:'합성 일정',authorLabel:'정리한 사람',source:{kind:'mine',url:'https://example.org/source',label:'합성 출처'},
  summary:'작업 순서',anchor:'last',steps:[step('a',-10),step('b',-9),step('c',-8),step('d',-7),step('e',0),step('n',0,'none')]};
const choose=(anchor:string|null):TakeChoice=>({anchor,selected:flow.steps.map(s=>s.id),past:{}});
test('relative week/month use calendar boundaries; current week and current month are still available',()=>{
  assert.equal(stepDate(step('w',1,'week'),'2024-12-27'),'2024-12-30');
  assert.equal(stepDate(step('m',1,'month'),'2024-12-31'),'2025-01-01');
  const d={...flow,steps:[step('w',0,'week'),step('m',0,'month')]};
  assert.deepEqual(resolveFlowSelection(d,{anchor:'2024-02-27',selected:['w','m'],past:{}},'2024-02-29').pastIds,[]);
  assert.equal(stepDate(step('relative',8),null),null);assert.throws(()=>stepDate(step('overflow',1),'9999-12-31'));
});
test('late items preserve Flow order, bounded redistribution, omitted and completed are distinct',()=>{
  const choice=choose('2024-03-05'),today='2024-03-01';
  assert.deepEqual(resolveFlowSelection(flow,choice,today).steps.slice(0,4).map(x=>x.date),Array(4).fill(today));
  const spread=spreadPast(flow,choice,today);
  assert.deepEqual(resolveFlowSelection(flow,spread,today).steps.slice(0,4).map(x=>x.date),[today,'2024-03-02','2024-03-03','2024-03-04']);
  // flow-import-v1: any day from today to the anchor; a day after the next step is allowed (the order changes), after the anchor is not.
  assert.deepEqual(pastDateBounds(flow,spread,'d',today),{min:today,max:'2024-03-05'});
  spread.past.a={action:'date',day:'2024-03-04'};assert.equal(resolveFlowSelection(flow,spread,today).steps[0].date,'2024-03-04');
  spread.past.d={action:'date',day:'2024-03-05'};assert.equal(resolveFlowSelection(flow,spread,today).steps[3].date,'2024-03-05');
  spread.past.d={action:'date',day:'2024-03-06'};assert.throws(()=>resolveFlowSelection(flow,spread,today));
  delete spread.past.a;
  spread.past.d={action:'done'};spread.past.b={action:'omit'};const rows=resolveFlowSelection(flow,spread,today);
  assert.deepEqual(rows.omitted,['b']);assert.equal(rows.steps.find(r=>r.step.id==='d')?.done,true);
  const calendar=publicCalendarSource(flow,spread,today)!;
  assert(!calendar.steps.some(s=>s.id==='d'||s.id==='b'));assert(calendar.steps.some(s=>s.id==='a'));
  assert.equal(publicCalendarSource(flow,choose(null),today),null);
  const span={...flow,steps:[step('주',0,'week')]};
  assert(publicMemo(span,{anchor:'2024-03-01',selected:['주'],past:{}},today).includes('2024-02-26~2024-03-03 안에'));
  assert.throws(()=>resolveFlowSelection(flow,{...choice,selected:['bad']},today));
});
test('memo and calendar retain source and author through a repeat without exposing an unchosen stage',()=>{
  const f={...flow,steps:[{...step('공개 반복',0),repeat:{rule:{freq:'daily' as const},untilOffset:3,count:null}},step('제외할 단계',4)]};
  const c={anchor:'2024-03-01',selected:['공개 반복'],past:{}};
  const memo=publicMemo(f,c,'2024-03-01');assert.match(memo,/## 반복\n[^\n]*2024-03-04까지/);assert(memo.includes('합성 출처'));assert(!memo.includes('제외할'));
  const cal=buildPublicCalendar(publicCalendarSource(f,c,'2024-03-01')!);
  assert(cal.text.includes('RRULE:'));assert(cal.text.replace(/\r\n /g,'').includes('example.org/source'));assert(!cal.text.includes('제외할'));
});
test('folder drafts are detached shareable copies with no private progress, raw ids, memo or actual date',()=>{
  const id=newFolderId(),first=newTaskId(),second=newTaskId();
  const fld=decide(null,{kind:'folder.put',id,opId:'f',at:0,row:{title:'연습 폴더',sort_key:'F'}},'device',0,null).folder!;
  const make=(id2:string,title:string,key:string)=>decide(null,{kind:'task.put',id:id2,opId:'x',at:1,row:{title,sort_key:key,do_unit:'day',do_date:'2024-03-01'}},'device',0,null).row!;
  const p={...make(first,'첫 할 일','A'),folder_id:id,memo:'비공개 본문',percent:37};
  const end={...make(second,'마지막 할 일','B'),folder_id:id,do_date:'2024-03-10',due_date:'2024-03-12'};
  const child={...make(newTaskId(),'하위 확인','C'),folder_id:null,parent_id:first};
  const nested={...child,id:newTaskId(),title:'두 번째 깊이',parent_id:child.id};
  const other={...p,id:newTaskId(),folder_id:newFolderId(),title:'다른 폴더'};
  const orphan={...child,id:newTaskId(),folder_id:id,parent_id:newTaskId(),title:'부모 없는 항목'};
  const raw={tasks:[end,nested,child,p,other,orphan,{...child,id:newTaskId(),parent_id:other.id,title:'다른 폴더의 하위'}],folders:[fld],dayRecords:[]};
  const r=folderDraft(raw,id,'last');assert.deepEqual(r.steps.map(s=>s.when.offset),[-9,0]);assert.equal(r.steps[1].dueOffset,2);
  assert.deepEqual(r.steps[0].subchecks.map(c=>c.title),[child.title,nested.title]);
  assert(!JSON.stringify(r).includes('다른 폴더'));assert(!JSON.stringify(r).includes(orphan.title));
  for(const secret of [first,second,id,'비공개 본문','2024-03','37'])assert(!JSON.stringify(r).includes(secret),secret);
  r.steps[0].title='고친 공개 글';assert.equal(p.title,'첫 할 일');
});
