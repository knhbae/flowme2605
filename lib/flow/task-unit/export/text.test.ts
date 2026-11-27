import test from 'node:test';
import assert from 'node:assert/strict';
import { createProgramPrivateSpace } from '../../integrated-poc/program-data';
import { textWorkspaceModel as M, type TextDocument } from '../../integrated-poc/text-workspace';
import { planMigration } from '../migration';
import { newTaskId, newFolderId } from '../model/ids';
import { decide } from '../model/conflict';
import type { TuRows, TuTask } from '../model/types';
import { buildTaskText } from './text';

const today='2099-05-13', full={kind:'all'} as const;
const base=decide(null,{kind:'task.put',opId:'new',id:newTaskId(),at:1,row:{title:'합성 할 일',do_unit:'none',do_date:null,sort_key:'M'}},'fixture',0,null).row!;
const folder=decide(null,{kind:'folder.put',opId:'newF',id:newFolderId(),at:1,row:{title:'합성 폴더',sort_key:'A'}},'fixture',0,null).folder!;
function row(id:string,patch:Partial<TuTask>):TuTask{return {...base,id,...patch};}

test('TXT includes dated independent and legacy notes with the same folder and date scope',()=>{
  const day='2099-05-10', stamp=day+'T00:00:00Z';
  const task=row('task-one',{folder_id:folder.id});
  const version={seq:1,created_at:stamp,updated_at:stamp,deleted_at:null,at_ms:1,device_id:'device-1'};
  const legacy:TuRows['dayRecords'][number]={...version,task_id:task.id,day,percent:40,moved_to:null,moved_unit:null,
    late_days:null,memo:null,do_time:null,done_subtask_ids:[],source:'user',ext:{rec_values:{note:'예전 원문'}}};
  const note={target_type:'task' as const,target_id:task.id,day,fields:{note:'  독립 원문  '},version:null,
    ...version};
  const occurrence:NonNullable<TuRows['occurrences']>[number]={...version,repeat_id:'repeat-gone',day,title_snapshot:'지난 반복',
    status:'done',percent:100,time:null,done_on:day,done_item_ids:[],detached_task_id:null,memo:null,ext:{rec_values:{note:'반복 옛 메모'}}};
  const rows:TuRows={tasks:[task],folders:[folder],dayRecords:[legacy,{...legacy,day:'2099-05-11'},{...legacy,day:today}],
    occurrences:[occurrence],recordNotes:[note,{...note,day:today,fields:{},deleted_at:stamp},
      {...note,target_type:'repeat',target_id:'repeat-gone',day:'2099-05-12',fields:{note:'반복 독립 메모'}}]};
  const all=buildTaskText({rows,today,scope:full}).text;
  for(const [date,text] of [[day,note.fields.note],['2099-05-11','예전 원문'],[day,'반복 옛 메모'],['2099-05-12','반복 독립 메모']])
    assert.ok(all.split('\n').some(line=>line.includes(date)&&line.includes(text)),text);
  assert.equal(all.split('예전 원문').length-1,1,'independent rows and tombstones override legacy text');
  const scoped=(scope:Parameters<typeof buildTaskText>[0]['scope'])=>buildTaskText({rows,today,scope}).text;
  assert.doesNotMatch(scoped({kind:'range',from:'2099-05-11',to:'2099-05-11'}),/독립 원문|반복/);
  assert.match(scoped({kind:'folder',folderId:folder.id}),/독립 원문/);
  assert.doesNotMatch(scoped({kind:'folder',folderId:folder.id}),/반복 옛 메모|반복 독립 메모/);
});

test('M-09 migrated tasks exported as E-02 reparse with the original v11 model',()=>{
  const space=createProgramPrivateSpace(), doc=(raw:string):TextDocument=>({id:'export-test',title:'합성',folder:'미분류',folderId:'folder-unfiled',
    lines:raw.split('\n').map((text,i)=>({id:'test-line-'+i,text}))});
  const original=doc('['+today+']\n- /합성 폴더\n  - [40%] 한글 준비\n    - 마감: 2099-05-15\n    - 시간: 09:30\n    - 메모: A&B\n    - [x] 하위 확인\n[미정]\n- [ ] 다음 할 일');
  space.text.folders.push({id:folder.id,title:folder.title,parentId:null}); space.text.documents.push(original);
  const originalParsed=M.parseDocument(original,space.text);
  for (const item of originalParsed.items) {
    const id=item.title==='다음 할 일'?'folder-unfiled':folder.id;
    space.text.itemScopes[item.id]=id;
    if(item.isCanonical) space.text.taskScopes[item.id]=id;
  }
  const result=planMigration({space},{pendingFolders:'match'},1);
  assert.equal(result.status,'preview'); assert.deepEqual(result.plan.blockers,[]);
  const rows={tasks:result.plan.tasks.map(t=>({...base,...t})),folders:result.plan.folders.map(f=>({...folder,...f})),dayRecords:[]};
  const {text,taskCount}=buildTaskText({rows,today,scope:full});
  assert.equal(taskCount,3); assert.match(text,/^FlowMe 할 일 · 2099년 5월 13일 내보냄/);
  const unpack=(d:TextDocument)=>M.parseDocument(d,space.text).items.map(t=>[t.title,t.date,t.due,t.time,t.note,t.inputPercent,t.done,t.depth]).sort();
  assert.deepEqual(unpack(doc(text)),unpack(original));
  assert.match(text,/- \/합성 폴더\n  - \[40%\] 한글 준비/);
});
test('ranges use inclusive periods, keep subtrees and omit unmatched folders and removed tasks',()=>{
  const rows:TuRows={tasks:[row('1',{title:'이번 주',do_unit:'week',do_date:'2099-05-11',folder_id:folder.id}),
    row('2',{title:'자식',parent_id:'1',status:'skipped'}),row('3',{title:'기한만',due_date:'2099-05-12'}),
    row('4',{title:'지난 일',do_unit:'day',do_date:'2099-05-11'}),row('5',{title:'삭제',deleted_at:today})],folders:[folder],dayRecords:[]};
  const range=buildTaskText({rows,today,scope:{kind:'range',from:'2099-05-12',to:'2099-05-12'}});
  assert.equal(range.taskCount,3); assert.match(range.text,/\[안 함\] 자식/);assert.match(range.text,/기한만/);assert.doesNotMatch(range.text,/지난 일|삭제/);
  assert.equal(buildTaskText({rows,today,scope:{kind:'folder',folderId:null}}).taskCount,2);
  assert.equal(buildTaskText({rows,today,scope:{kind:'folder',folderId:folder.id}}).taskCount,2);
});
test('repeat source anchor is printed once as a rule; free memo lines never turn into extra tasks',()=>{
  const rows:TuRows={folders:[folder],dayRecords:[],tasks:[row('series',{title:'그늘',repeat_from:{migration_series:'series'}}),row('one',{title:'일반',memo:'첫 줄\n- [ ] 메모 안 문법'})],
    repeats:[{id:'series',title:'달리기',sort_key:'B',rule:{freq:'daily'},start_date:today,ends:{kind:'count',count:3},folder_id:folder.id,
      checklist:[{id:'a',title:'신발'}],time:'07:00',memo:'메모',deleted_at:null,stopped_on:null,prev_repeat_id:null,notify_off:false,
      seq:1,created_at:today,updated_at:today,ext:{},delete_batch:null,origin:null,groups:{}} as NonNullable<TuRows['repeats']>[number]]};
  const before=JSON.stringify(rows);const a=buildTaskText({rows,today,scope:full});
  assert.equal(JSON.stringify(rows),before);assert.equal(a.taskCount,2);assert.equal(a.text.match(/달리기/g)?.length,1);
  assert.doesNotMatch(a.text,/그늘/);assert.match(a.text,/- 메모: - \[ \] 메모 안 문법/);assert.match(a.text,/\[반복\][\s\S]+@매일[\s\S]+3회/);
  assert.equal(buildTaskText({rows,today,scope:{kind:'range',from:'2099-06-01',to:'2099-06-02'}}).taskCount,0);
});
