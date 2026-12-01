'use client';
import { useEffect,useMemo,useRef,useState,useSyncExternalStore } from 'react';
import { endOfMonth,isTuDate } from '../../../../lib/flow/task-unit/compute/dates';
import { runMigrationWork,type ExportJob,type ExportResult } from '../migration/work';
import type { TuExportScope } from '../../../../lib/flow/task-unit/export/types';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuRows } from '../../../../lib/flow/task-unit/model/types';
import { DailyDialog } from '../daily/DailyDialog';
import { downloadText } from '../migration/client';
import { receiveBackup,type RequestBackup } from './backup';
import styles from './Export.module.css';

type Format='text'|'ics';
type Props={store:TuStore;owner:string;today:string;initial:TuExportScope;backup?:RequestBackup;openSave:()=>void;close:()=>void};
export function exportSelection(kind:TuExportScope['kind'],choice:string,from:string,to:string,folders:TuRows['folders']):TuExportScope|null{
  if(kind==='all')return {kind};
  if(kind==='range')return isTuDate(from)&&isTuDate(to)&&from<=to?{kind,from,to}:null;
  if(choice==='none')return {kind,folderId:null};
  const folder=folders.find(f=>!f.deleted_at&&choice==='folder:'+f.id);
  return folder?{kind,folderId:folder.id}:null;
}

const noTimeBlocks=():readonly import('../../../../lib/flow/task-unit/model/time-blocks').TuTimeBlock[]=>EMPTY_BLOCKS;
const EMPTY_BLOCKS:readonly import('../../../../lib/flow/task-unit/model/time-blocks').TuTimeBlock[]=[];
function Backup({request,owner,today,unsent,openSave}:{request?:RequestBackup;owner:string;today:string;unsent:boolean;openSave:()=>void}){
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>pending.current?.abort(),[]);
  async function save(){
    if(!request||pending.current)return;
    const controller=new AbortController();pending.current=controller;setBusy(true);setMessage('');
    try{
      const json=await receiveBackup(request,controller.signal,owner);
      if(!controller.signal.aborted)downloadText('FlowMe-개인백업-'+today+'.json',json,'application/json;charset=utf-8');
    }catch{
      if(!controller.signal.aborted)setMessage('백업 파일을 받지 못했습니다. 연결과 로그인 상태를 확인하고 다시 시도해 주세요.');
    }finally{pending.current=null;if(!controller.signal.aborted)setBusy(false);}
  }
  return <section className={styles.backup} aria-label="개인 백업"><h3>개인 백업</h3>
    <p>계정 전체에서 서버에 저장된 내용을 JSON 파일로 받습니다.</p>
    {unsent&&<p role="status">이 기기에만 남은 글이나 아직 보내지 않은 변경은 백업에 들어가지 않습니다.</p>}
    {request&&<button type="button" disabled={busy} onClick={()=>void save()}>{busy?'백업 준비 중…':'개인 백업 받기'}</button>}
    <button type="button" onClick={openSave}>저장 상태 열기</button>{message&&<p role="alert">{message}</p>}</section>;
}

export function downloadExport(format:Format,text:string,today:string,save=downloadText){
  save('FlowMe-'+today+(format==='ics'?'.ics':'.txt'),text,format==='ics'?'text/calendar;charset=utf-8':'text/plain;charset=utf-8');
}
function FileActions({format,text,today,available}:{format:Format;text:string;today:string;available:boolean}){
  const [copied,setCopied]=useState<string|null>(null),[manual,setManual]=useState<string|null>(null),[error,setError]=useState(false);
  const field=useRef<HTMLTextAreaElement>(null);
  useEffect(()=>{if(manual===text&&field.current){field.current.focus();field.current.select();}},[manual,text]);
  async function copy(){
    try{await navigator.clipboard.writeText(text);setCopied(text);setManual(null);}
    catch{setCopied(null);setManual(text);}
  }
  return <><div className={styles.actions}>
    {format==='text'&&<button type="button" onClick={()=>void copy()}>복사</button>}
    <button type="button" disabled={!available} onClick={()=>{try{downloadExport(format,text,today);setError(false);}catch{setError(true);}}}>파일로 받기</button>
    {copied===text&&<span role="status">복사했습니다.</span>}</div>
    {manual===text&&<label>아래 글을 선택해 복사하세요.<textarea ref={field} className={styles.manual} readOnly value={text}/></label>}
    {error&&<p role="alert">파일을 준비하지 못했습니다. 다시 시도해 주세요.</p>}</>;
}

type CompletedResult=ExportResult|{format:'failed'};
type PreviewState=CompletedResult|{format:'pending'}|null;
type CompletedJob={job:ExportJob;value:CompletedResult};
export function visibleExport(job:ExportJob|null,reply:CompletedJob|null):PreviewState{
  return job?(reply?.job===job?reply.value:{format:'pending'}):null;
}
export function ExportPreview({result,today,format,omit,folderScope,changeOmit,retry}:{
  result:PreviewState;today:string;format:Format;omit:boolean;folderScope:boolean;changeOmit:(value:boolean)=>void;retry:()=>void;
}){
  return <section aria-label="내보내기 미리 보기">
      {format==='ics'&&(omit||result?.format==='ics'&&result.periodGroups>0)&&<label><input type="checkbox" checked={omit} onChange={e=>changeOmit(e.target.checked)}/> 주·달 묶음 빼기</label>}
      <h3>미리 보기</h3>
      {!result&&<p role="status">{folderScope?'내보낼 폴더를 골라 주세요.':'시작하는 날과 끝나는 날을 확인해 주세요.'}</p>}
      {result?.format==='pending'&&<p role="status">미리 보기를 만들고 있습니다.</p>}
      {result?.format==='failed'&&<><p role="alert">이 범위의 파일을 준비하지 못했습니다.</p><button type="button" onClick={retry}>다시 만들기</button></>}
      {result?.format==='text'&&<><p>할 일 {result.taskCount}개</p><pre className={styles.preview} tabIndex={0}>{result.text}</pre></>}
      {result?.format==='ics'&&<><p>일정 {result.eventCount}개 · 날짜가 없어 빠진 할 일 {result.omittedUndated}개</p>
        {result.preview.length>0&&<ul className={styles.preview} tabIndex={0}>{result.preview.map(({title,when},i)=><li key={i}>{title}<small>{when}</small></li>)}</ul>}</>}
      {(result?.format==='ics'||result?.format==='text')&&<FileActions key={format} format={result.format} text={result.text} today={today} available={result.format==='text'||result.eventCount>0}/>}
    </section>;
}

export function ExportSheet({store,owner,today,initial,backup,openSave,close}:Props){
  const [scopeKind,setScopeKind]=useState(initial.kind),[format,setFormat]=useState<Format>('text');
  const [choice,setChoice]=useState(initial.kind==='folder'?(initial.folderId===null?'none':'folder:'+initial.folderId):'');
  const [from,setFrom]=useState(initial.kind==='range'?initial.from:today.slice(0,7)+'-01');
  const [to,setTo]=useState(initial.kind==='range'?initial.to:endOfMonth(today)),[omit,setOmit]=useState(false);
  const tasks=useSyncExternalStore(store.subscribe,store.getTasks,store.getTasks);
  const folders=useSyncExternalStore(store.subscribe,store.getFolders,store.getFolders);
  const repeats=useSyncExternalStore(store.subscribe,store.getRepeats,store.getRepeats);
  const occurrences=useSyncExternalStore(store.subscribe,store.getOccurrences,store.getOccurrences);
  const recordNotes=useSyncExternalStore(store.subscribe,store.getRecordNotes,store.getRecordNotes);
  const readBlocks=store.getTimeBlocks??noTimeBlocks;
  const timeBlocks=useSyncExternalStore(store.subscribe,readBlocks,readBlocks);
  const memos=useSyncExternalStore(store.subscribe,store.getDayMemos,store.getDayMemos);
  const settings=useSyncExternalStore(store.subscribe,store.getSettings,store.getSettings);
  const unsent=useSyncExternalStore(store.subscribeStatus,store.getHasUnsent,store.getHasUnsent);
  const rows=useMemo<TuRows>(()=>({tasks:tasks.map(t=>store.getTask(t.id)??t),folders:[...folders],repeats:[...repeats],occurrences:[...occurrences],
    dayMemos:[...memos],dayRecords:tasks.flatMap(t=>store.getDayRecords(t.id)),recordNotes:[...recordNotes],timeBlocks:[...timeBlocks]}),
    [store,tasks,folders,repeats,occurrences,memos,recordNotes,timeBlocks]);
  const scope=useMemo(()=>exportSelection(scopeKind,choice,from,to,rows.folders),[scopeKind,choice,from,to,rows.folders]);
  const [retry,setRetry]=useState(0);
  const job=useMemo<ExportJob|null>(()=>scope?{kind:'export',owner,format,omit,source:{rows,scope,today,notifications:settings.notifications}}:null,
    [owner,rows,scope,today,settings.notifications,format,omit,retry]);
  const [reply,setReply]=useState<CompletedJob|null>(null);
  useEffect(()=>{
    if(!job)return;
    const controller=new AbortController();
    void runMigrationWork(job,controller.signal).then(value=>{
      if(!controller.signal.aborted)setReply({job,value});
    },()=>{if(!controller.signal.aborted)setReply({job,value:{format:'failed'}});});
    return ()=>controller.abort();
  },[job]);
  // Invalidate immediately during render. A queued reply for an old scope must never become a file action.
  const result=visibleExport(job,reply);
  return <DailyDialog title="글로 내보내기" close={close}><div className={styles.body}>
    <fieldset><legend>범위</legend><div className={styles.choices}>
      {([['all','전체'],['folder','폴더 고르기'],['range','기간']] as const).map(([key,label])=><button type="button" key={key} aria-pressed={scopeKind===key} onClick={()=>setScopeKind(key)}>{label}</button>)}</div>
      {scopeKind==='folder'&&<label>내보낼 폴더 <select value={choice} onChange={e=>setChoice(e.target.value)}>
        <option value="">폴더를 고르세요</option><option value="none">폴더 없는 할 일</option>
        {rows.folders.filter(f=>!f.deleted_at).map(f=><option key={f.id} value={'folder:'+f.id}>{f.title}</option>)}</select></label>}
      {scopeKind==='range'&&<div className={styles.dates}><label>시작하는 날<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label>
        <label>끝나는 날<input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label></div>}</fieldset>
    <fieldset><legend>형식</legend><div className={styles.choices}>
      <button type="button" aria-pressed={format==='text'} onClick={()=>setFormat('text')}>글</button>
      <button type="button" aria-pressed={format==='ics'} onClick={()=>setFormat('ics')}>캘린더 파일</button></div>
    </fieldset>
    <ExportPreview {...{result,today,format,omit}} retry={()=>setRetry(n=>n+1)} folderScope={scopeKind==='folder'} changeOmit={setOmit}/><Backup request={backup} {...{owner,today,unsent,openSave}}/><a href="/alpha/migration?view=archive">예전 글 보기</a>
  </div></DailyDialog>;
}
