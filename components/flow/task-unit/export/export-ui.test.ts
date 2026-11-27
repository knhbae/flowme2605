import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { decide } from '../../../../lib/flow/task-unit/model/conflict';
import { newTaskId,newFolderId,newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuRows,TuTask } from '../../../../lib/flow/task-unit/model/types';
import { buildTaskText } from '../../../../lib/flow/task-unit/export/text';
import { runMigrationWork,type ExportJob,type WorkerReply } from '../migration/work';
import { calculateMigration } from '../migration/migration.worker';
import { buildCalendar } from '../../../../lib/flow/task-unit/export/calendar';
Object.assign(globalThis,{React});const requireUi=createRequire(__filename);
requireUi.extensions['.css']=m=>{m.exports={};};
const {ExportSheet,ExportPreview,exportSelection,downloadExport,visibleExport}=requireUi('./ExportSheet') as typeof import('./ExportSheet');
const today='2026-11-19',scope={kind:'all'} as const;
const view=(type:React.ElementType,props:object)=>renderToStaticMarkup(React.createElement(type,props));
const head=(id:string)=>({id,at:1,opId:newOpId()});
const folder=decide(null,{...head(newFolderId()),kind:'folder.put',row:{title:'이사 준비',sort_key:'A'}},'dev',1,null).folder!;
const base=decide(null,{...head(newTaskId()),kind:'task.put',row:{title:'서류  확인',sort_key:'B',do_unit:'day',do_date:today}},'dev',1,null).row!;
const task=(p:Partial<TuTask>)=>({...base,id:newTaskId(),...p});
const rows:TuRows={tasks:[task({folder_id:folder.id,memo:'  챙길 글'}),task({title:'아직 날짜 없는 글',do_unit:'none',do_date:null}),
  task({title:'짐 싸기',folder_id:folder.id,do_unit:'week',do_date:'2026-11-16'})],folders:[folder],dayRecords:[]};
const shared={today,omit:false,folderScope:false,changeOmit:()=>{},retry:()=>{}};
function job(format:ExportJob['format'],chosen:ExportJob['source']['scope']=scope,omit=false):ExportJob{
  return {kind:'export',owner:'fixture-owner',format,omit,source:{rows,today,scope:chosen}};
}
// Exercise the actual message dispatcher and calculator; control the time replies arrive.
function dispatch(request:ExportJob,signal?:AbortSignal){
  let response:WorkerReply;
  const port={onmessage:null as Worker['onmessage'],onerror:null as Worker['onerror'],onmessageerror:null as Worker['onmessageerror'],
    postMessage:(input:ExportJob)=>{response=calculateMigration(structuredClone(input));},terminate:()=>{}};
  const promise=runMigrationWork(request,signal,()=>port);
  return {promise,complete:(reply?:WorkerReply)=>port.onmessage?.call({} as Worker,new MessageEvent('message',{data:reply??response}))};
}
async function complete(input:ExportJob){
  const call=dispatch(input);call.complete();return {job:input,value:await call.promise};
}
test('the text preview and file use the chosen scope; missing folder and reversed dates cannot export',async()=>{
  assert.equal(exportSelection('folder','','','',rows.folders),null);
  assert.equal(exportSelection('range','','2026-11-20',today,rows.folders),null);
  assert.deepEqual(exportSelection('folder','none','','',rows.folders),{kind:'folder',folderId:null});
  const chosen=exportSelection('folder','folder:'+folder.id,'','',rows.folders)!;
  assert.deepEqual(chosen,{kind:'folder',folderId:folder.id});
  const input=job('text',chosen),result=visibleExport(input,await complete(input));
  const page=view(ExportPreview,{...shared,result,format:'text'});
  assert.ok(page.includes(buildTaskText({rows,today,scope:chosen}).text));assert.doesNotMatch(page,/아직 날짜 없는 글/);
  assert.match(page,/>복사<\/button>/);assert.match(page,/>파일로 받기<\/button>/);
  assert.doesNotMatch(view(ExportPreview,{...shared,result:null,format:'text'}),/파일로 받기|>복사</);
});
test('calendar preview shows rendered event names, omitted undated count, a working group choice and download only',async()=>{
  const full=buildCalendar({rows,today,scope}),trimmed=buildCalendar({rows,today,scope},{omitPeriodGroups:true});
  assert.ok(full.eventCount>trimmed.eventCount);assert.ok(full.omittedUndated>0);
  for(const [omit,model] of [[false,full],[true,trimmed]] as const){
    const input=job('ics',scope,omit),result=visibleExport(input,await complete(input));
    const html=view(ExportPreview,{...shared,result,format:'ics',omit});
    assert.ok(html.includes('일정 '+model.eventCount+'개'));assert.ok(html.includes('날짜가 없어 빠진 할 일 '+model.omittedUndated+'개'));
    for(const event of model.preview)assert.ok(html.includes(event.title));
    assert.match(html,/주·달 묶음 빼기/);assert.match(html,/>파일로 받기<\/button>/);assert.doesNotMatch(html,/>복사<\/button>|BEGIN:VCALENDAR/);
  }
});
test('folder entry starts at that folder, warns about pending local writes, and makes no backup request on open',()=>{
  const store={getTasks:()=>rows.tasks,getTask:(id:string)=>rows.tasks.find(t=>t.id===id),getFolders:()=>rows.folders,getDayRecords:()=>[],
    getRepeats:()=>[],getOccurrences:()=>[],getRecordNotes:()=>[],getDayMemos:()=>[],getHasUnsent:()=>true,getSettings:()=>({notifications:{}}),subscribe:()=>()=>{},subscribeStatus:()=>()=>{}} as unknown as TuStore;
  const html=view(ExportSheet,{store,today,owner:'fixture',initial:{kind:'folder',folderId:folder.id},backup:()=>assert.fail(),
    openSave:()=>{},close:()=>{}});
  assert.ok(html.includes('value="folder:'+folder.id+'" selected'));assert.match(html,/미리 보기를 만들고 있습니다/);
  assert.doesNotMatch(html,/서류  확인|아직 날짜 없는 글|파일로 받기|>복사</);
  for(const label of ['개인 백업 받기','아직 보내지 않은 변경','저장 상태 열기','예전 글 보기'])assert.ok(html.includes(label));
  const entry=readFileSync(resolve(__dirname,'../today/TuToday.tsx'),'utf8');
  assert.match(entry,/sheet==='export' && <ExportSheet/);
});

test('the downloaded text and calendar payloads keep their produced bytes, filename and content type',()=>{
  const source={rows,today,scope};const text=buildTaskText(source).text,calendar=buildCalendar(source).text;
  const received:string[][]=[];const save=(name:string,payload:string,mime='')=>{received.push([name,payload,mime]);};
  downloadExport('text',text,today,save);downloadExport('ics',calendar,today,save);
  assert.deepEqual(received,[['FlowMe-'+today+'.txt',text,'text/plain;charset=utf-8'],['FlowMe-'+today+'.ics',calendar,'text/calendar;charset=utf-8']]);
  assert.match(received[1][1],/BEGIN:VCALENDAR\r\n/);assert.ok(received[0][1].includes('  챙길 글'));
});

test('a new account or scope immediately loses the old file; only its own finished job enables actions',async()=>{
  const first=job('text'),saved=await complete(first),second=job('ics',{kind:'folder',folderId:folder.id});
  const accountJob={...second,owner:'other-owner'};
  assert.equal(visibleExport(null,saved),null);
  for(const current of [second,accountJob]){
    const pending=view(ExportPreview,{...shared,format:current.format,result:visibleExport(current,saved)});
    assert.match(pending,/만들고 있습니다/);assert.doesNotMatch(pending,/파일로 받기|복사|서류  확인/);
  }
  const controller=new AbortController(),outdated=dispatch(second,controller.signal);
  controller.abort();outdated.complete();await assert.rejects(outdated.promise,/session-changed/);
  const fresh=await complete(accountJob);assert.equal(visibleExport(accountJob,fresh),fresh.value);
  assert.notEqual(visibleExport(second,fresh),fresh.value);
  const wrong=dispatch(accountJob);wrong.complete({kind:'export',owner:accountJob.owner,value:{format:'text',text:'이전 응답',taskCount:1}});
  await assert.rejects(wrong.promise,/worker-failed/);
  const empty=job('ics',{kind:'range',from:'2020-01-01',to:'2020-01-01'}),r=await complete(empty);
  const rendered=view(ExportPreview,{...shared,format:'ics',result:visibleExport(empty,r)});
  assert.match(rendered,/일정 0개/);assert.match(rendered,/<button type="button" disabled="">파일로 받기/);
});
