import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addDays, isTuDate, periodEnd } from '../../../../lib/flow/task-unit/compute/dates';
import { blockKey } from '../../../../lib/flow/task-unit/compute/today-window';
import { folderSummary, getBlock, shortDay, shortDayWithWeekday, type TaskBlocks } from '../../../../lib/flow/task-unit/compute/workspace';
import type { FlowImport } from '../../../../lib/flow/task-unit/flow/api';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask, TuWhen } from '../../../../lib/flow/task-unit/model/types';
import { DateSheet } from '../line/DateSheet';
import { FolderRepeats } from '../repeat/RepeatList';
import type { RenderBlock } from '../today/DayBlock';
import { useTaskActions } from '../actions/TaskActions';
import { FolderForm } from './FolderForm';
import { useFlows } from '../flows/FlowContext';
import { FolderIcon, folderColors } from './FolderIcon';
import styles from '../today/TuToday.module.css';

type Props={store:TuStore; folders:readonly TuFolder[];tasks:readonly TuTask[];day:string;blocks:TaskBlocks;
  selected:string|null;open:(id:string|null)=>void;render:RenderBlock;wide:boolean;search:()=>void;exportFolder?:(id:string)=>void};
function folderPath(folder:TuFolder,folders:readonly TuFolder[]) {
  const parent=folder.parent_id && folders.find(other=>other.id===folder.parent_id && !other.deleted_at);
  return (parent?parent.title+' › ':'')+folder.title;
}
function nextLabel(row:TuTask,today:string) {
  if(row.do_date===today)return '오늘: '+row.title;
  if(row.do_date===addDays(today,1))return '내일: '+row.title;
  return '다음: '+(row.do_date?shortDay(row.do_date)+' ':'')+row.title;
}
function folderTiming(folder:TuFolder,run?:FlowImport) {
  const source=folder.source;
  const imported=!!source&&typeof source==='object'&&!Array.isArray(source)&&typeof source.import_id==='string';
  const migratedAnchor=imported&&isTuDate(source.anchor_date)?source.anchor_date:null;
  const date=run?run.anchor:folder.end_date??migratedAnchor;
  const savedName=imported?folder.ext.baseName:folder.ext.endName;
  const name=typeof savedName==='string'?savedName.trim():'';
  return {imported,date,name:name||(run?.flow.anchor==='first'?'시작하는 날':null)};
}
function daysLabel(days:number,name:string|null=null,todayLabel='오늘') {
  if(days>0)return name?name+'까지 '+days+'일':days+'일 남음';
  if(days===0)return name?'오늘 '+name:todayLabel;
  return (name?name+' ':'')+(-days)+'일 지남';
}
function ProgressRing({done,total,color}:{done:number;total:number;color:string|null}) {
  const percent=total?Math.round(done*100/total):0;
  const tint=folderColors[color??'indigo']?.[1]??folderColors.indigo[1];
  return <span className={styles.progressRing} role="progressbar" aria-label="폴더 진행" aria-valuenow={percent}
    aria-valuemin={0} aria-valuemax={100} aria-valuetext={total+'개 중 '+done+'개 끝냄'}
    style={{background:'conic-gradient('+tint+' '+percent+'%, var(--line) 0)'}}><span>{percent}%</span></span>;
}
function sourceLink(folder:TuFolder) {
  const source=folder.source;
  if(!source || typeof source!=='object' || Array.isArray(source))return null;
  const url=source.url??source.source_url;
  if(typeof url!=='string')return null;
  try {const parsed=new URL(url);return ['https:','http:'].includes(parsed.protocol)?parsed.href:null;}catch{return null;}
}
function FolderDetail({folder,store,folders,tasks,day,blocks,render,open,edit,remove,exportFolder}:Props & {folder:TuFolder;edit:()=>void;remove:(withTasks:boolean)=>void}) {
  const [extras,setExtras]=useState<TuWhen[]>([]), [past,setPast]=useState(false), [datePicker,setDatePicker]=useState(false);
  const [deleting,setDeleting]=useState(false);
  const detail=useRef<HTMLElement>(null), initial=useRef(false);
  const flows=useFlows();
  const run=flows?.imports.find(i=>i.folderId===folder.id&&!i.undone);
  const {date:end,name:endName,imported}=folderTiming(folder,run);
  const summary=useMemo(()=>folderSummary(end===folder.end_date?folder:{...folder,end_date:end},tasks,day),[folder,end,tasks,day]);
  const anchorLabel=(endName??'기준일')+' '+(end?shortDayWithWeekday(end)+'요일':'없음')+
    (summary.remainingDays!==null&&!summary.finished&&!summary.ended?' · '+daysLabel(summary.remainingDays):'');
  const groups=useMemo(()=>{
    const dates=new Map<string,TuWhen>();
    const include=(when:TuWhen)=>dates.set(blockKey(when.do_unit,when.do_date),when);
    include({do_unit:'day',do_date:day,do_time:null});include({do_unit:'none',do_date:null,do_time:null});
    for(const row of summary.rows)include(row);
    for(const extra of extras)include(extra);
    const anchor=(when:TuWhen)=>when.do_date && when.do_date<=day && (periodEnd(when.do_unit,when.do_date)??'')>=day?day:(when.do_date??'9999-12-31');
    return [...dates.values()].sort((a,b)=>anchor(a).localeCompare(anchor(b)) || Number(a.do_unit==='day')-Number(b.do_unit==='day') || (a.do_date??'').localeCompare(b.do_date??''));
  },[summary,extras,day]);
  const pastGroups=new Set(groups.filter(when=>{
    const rows=getBlock(blocks,when.do_unit,when.do_date,folder.id).unfiled.filter(line=>line.depth===0);
    return rows.length && !!when.do_date && (periodEnd(when.do_unit,when.do_date)??day)<day && rows.every(line=>line.task.status!=='open');
  }).map(when=>blockKey(when.do_unit,when.do_date)));
  const countPast=summary.rows.filter(row=>pastGroups.has(blockKey(row.do_unit,row.do_date))).length;
  useLayoutEffect(()=>{
    if(initial.current || !detail.current)return;
    initial.current=true;
    const first=detail.current.querySelector<HTMLElement>('[data-tu-day="'+day+'"]');
    if(first && groups.some(when=>when.do_date && when.do_date<day && !pastGroups.has(blockKey(when.do_unit,when.do_date)))) {
      detail.current.scrollTop+=first.getBoundingClientRect().top-detail.current.getBoundingClientRect().top-48;
    }
  },[day,groups,pastGroups]);
  function choose(when:TuWhen) {
    setExtras(previous=>[...previous.filter(item=>item.do_unit!==when.do_unit || item.do_date!==when.do_date),when]);setPast(true);setDatePicker(false);
    requestAnimationFrame(()=>{
      const field=detail.current?.querySelector<HTMLTextAreaElement>('[data-tu-unit="'+when.do_unit+'"][data-tu-date="'+(when.do_date??'')+'"] textarea[data-tu-blank="true"]');
      field?.focus();
    });
  }
  const authorDeleted=!!folder.source&&typeof folder.source==='object'&&!Array.isArray(folder.source)&&folder.source.kind==='author-deleted';
  const link=authorDeleted?null:sourceLink(folder);
  return <section className={styles.folderDetail} ref={detail} data-tu-pane="" aria-label={folder.title}>
    <div className={styles.folderSticky}><button type="button" onClick={()=>open(null)}>‹ 내 폴더</button>
      <span><FolderIcon icon={folder.icon}/> {folder.title}</span></div>
    <header className={styles.folderHero} data-tu-folder-target={folder.id}>
      <FolderIcon icon={folder.icon??(folder.source?'flow':'folder')} color={folder.color} size={40}/>
      {(end||run) && <ProgressRing done={summary.done} total={summary.rows.length} color={folder.color}/>}
      <h2>{folderPath(folder,folders)}</h2>
      {typeof folder.ext.memo==='string' && folder.ext.memo && <p className={styles.folderMemo}>{folder.ext.memo}</p>}
      <p>남은 일 {summary.open.length}개 · 끝낸 일 {summary.done}개 · 밀린 일 {summary.late}개</p>
      {(end || !!folder.source) && <p>{end&&!(flows&&imported)&&(endName??(folder.source?'기준일':'끝나는 날'))+' '+shortDay(end)+' · '}{summary.rows.length}개 중 {summary.done}개 끝냄</p>}
      {!!folder.source && <p>{authorDeleted?'작성자가 지운 Flow':'가져온 Flow'} {link && <a href={link} target="_blank" rel="noreferrer">출처 보기</a>}</p>}
      {flows&&imported&&<p><button disabled={store.readOnly} aria-label={anchorLabel+'. 기준일 바꾸기'} onClick={()=>flows.openRun(folder.id,'anchor')}>{anchorLabel}</button> {run?.pausedAt||folder.ext.flow_paused_at?'잠시 멈춤':''} {run&&<button onClick={()=>flows.openRun(folder.id,'copy')}>출처 보기</button>}</p>}
      <div className={styles.tools}>{flows&&<><button disabled={store.readOnly} onClick={()=>flows.startDraft(folder.id)}>Flow로 내기</button>
      {imported&&<button disabled={store.readOnly} onClick={()=>flows.openRun(folder.id)}>가져온 Flow 옵션</button>}</>}<button type="button" disabled={store.readOnly} onClick={edit}>폴더 고치기</button>
      <button type="button" disabled={store.readOnly} onClick={()=>setDatePicker(!datePicker)}>＋ 날짜</button>
      {exportFolder&&<button type="button" onClick={()=>exportFolder(folder.id)}>이 폴더 내보내기</button>}
      <button type="button" disabled={store.readOnly} onClick={()=>summary.rows.length?setDeleting(true):void remove(false)}>폴더 지우기</button></div>
    </header>
    {datePicker && <DateSheet value={day} when={{do_date:day,do_unit:'day',do_time:null}} chooseWhen={choose}/>}
    {deleting && <div className={styles.overlay}><section className={styles.sheet} role="dialog" aria-label="폴더 지우기"><h2>폴더 안의 할 일은 어떻게 할까요?</h2>
      <button type="button" onClick={()=>void remove(false)}>할 일은 폴더 없이 남기기</button><button type="button" onClick={()=>void remove(true)}>할 일도 같이 지우기</button>
      <button type="button" onClick={()=>setDeleting(false)}>취소</button></section></div>}
    <FolderRepeats store={store} folderId={folder.id} today={day}/>
    {countPast>0 && <button type="button" aria-expanded={past} onClick={()=>setPast(!past)}>지난 일 {countPast}개</button>}
    {groups.map(when=>{
      const key=blockKey(when.do_unit,when.do_date);
      return !past && pastGroups.has(key)?null:<div key={key}>{render(getBlock(blocks,when.do_unit,when.do_date,folder.id),{folderId:folder.id})}</div>;
    })}
  </section>;
}
export function FoldersView(props:Props) {
  const {store,folders,tasks,selected,open,day,wide}=props;
  const {removeFolder}=useTaskActions(),flows=useFlows();
  const setFoldersVisible=flows?.setFoldersVisible;
  useEffect(()=>{
    setFoldersVisible?.(true);
    return ()=>setFoldersVisible?.(false);
  },[setFoldersVisible]);
  const imports=flows?.imports;
  const owned=flows?.state?.flows;
  const publishedFolders=useMemo(()=>new Set(owned?.filter(flow=>flow.published&&!flow.archived).map(flow=>flow.folderId)),[owned]);
  const libraryLabel=owned?.some(flow=>flow.draft||flow.published)?'내가 낸 Flow':
    imports?.some(item=>item.undone)?'가져오기 취소한 Flow':null;
  const currentFolder=useRef(selected);currentFolder.current=selected;
  const [form,setForm]=useState<'new'|'edit'|null>(null),[completed,setCompleted]=useState(false),[grid,setGrid]=useState(true),[sort,setSort]=useState('순서');
  const folder=folders.find(row=>row.id===selected && !row.deleted_at);
  const list=useMemo(()=>{
    const byId=new Map<string,TuTask[]>();
    for(const row of tasks)if(row.folder_id && !row.deleted_at && !row.parent_id) {
      const items=byId.get(row.folder_id);if(items)items.push(row);else byId.set(row.folder_id,[row]);
    }
    const runs=new Map(imports?.filter(run=>!run.undone).map(run=>[run.folderId,run]));
    return folders.filter(item=>!item.deleted_at).map(item=>{
      const {date,name}=folderTiming(item,runs.get(item.id));
      return {item,endName:name,summary:folderSummary(date===item.end_date?item:{...item,end_date:date},byId.get(item.id)??[],day)};
    }).sort((a,b)=>
      Number(b.item.pinned)-Number(a.item.pinned) || (sort==='이름'?a.item.title.localeCompare(b.item.title,'ko'):sort==='최근 고침'?b.item.updated_at.localeCompare(a.item.updated_at):a.item.sort_key.localeCompare(b.item.sort_key)));
  },[folders,tasks,day,sort,imports]);
  useEffect(()=>{if(selected && !folder)open(null);},[selected,folder,open]);
  function card({item,endName,summary}:typeof list[number]) {
    return <button type="button" key={item.id} className={styles.folderCard} aria-current={folder?.id===item.id?'true':undefined}
      data-tu-folder-target={item.id} onClick={()=>open(item.id)}>
      <FolderIcon icon={item.icon??(item.source?'flow':'folder')} color={item.color}/>
      <span><strong>{item.pinned?'⌖ ':''}{folderPath(item,folders)}</strong>
      {!!item.source && <small>가져온 Flow</small>}{publishedFolders.has(item.id)&&<small>공개 중</small>}{summary.late>0 && <small>밀린 일 {summary.late}개</small>}
      <small>{summary.finished || summary.ended?'끝남'+(summary.ended?' · '+shortDay(summary.ended):''):item.end_date || item.source?
        (summary.remainingDays!==null?daysLabel(summary.remainingDays,endName,'오늘 끝남')+' · ':'')+summary.rows.length+'개 중 '+summary.done+'개 끝냄':
        '이번 주 남은 일 '+summary.week+'개 · '+(item.updated_at.startsWith(day)?'오늘 고침':shortDay(item.updated_at.slice(0,10))+' 고침')}</small>
      {summary.open[0] && <small>{nextLabel(summary.open[0],day)}</small>}</span>
      {(item.end_date||item.source) && <ProgressRing done={summary.done} total={summary.rows.length} color={item.color}/>}
    </button>;
  }
  return <div className={styles.foldersLayout} data-detail={!!folder}>
    <section className={styles.folderList} aria-label="폴더 목록" data-tu-pane="">
      {!wide&&<button type="button" aria-label="찾기" onClick={props.search}><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></svg></button>}
      {flows&&!store.readOnly&&libraryLabel&&<button onClick={flows.openLibrary}>{libraryLabel}</button>}
      <div className={styles.tools}><h2>내 폴더</h2><button type="button" disabled={store.readOnly} onClick={()=>setForm('new')}>＋ 새 폴더</button>
      <select aria-label="폴더 정렬" value={sort} onChange={e=>setSort(e.target.value)}>{['순서','이름','최근 고침'].map(label=><option key={label}>{label}</option>)}</select>
      {wide && <button type="button" onClick={()=>setGrid(!grid)}>{grid?'목록 보기':'카드 보기'}</button>}</div>
      <div className={wide && grid?styles.cardGrid:styles.cardList}>{list.filter(row=>!row.summary.finished && !row.summary.ended).map(card)}</div>
      {list.some(row=>row.summary.finished || row.summary.ended) && <><button type="button" onClick={()=>setCompleted(!completed)} aria-expanded={completed}>끝난 폴더</button>
        {completed && list.filter(row=>row.summary.finished || row.summary.ended).map(card)}</>}
    </section>
    {folder && <FolderDetail key={folder.id} {...props} folder={folder} edit={()=>setForm('edit')} remove={async withTasks=>{
      if(await removeFolder(folder.id,withTasks) && currentFolder.current===folder.id)open(null);
    }}/>}
    {form && <FolderForm store={store} folder={form==='edit'?folder:undefined} open={open} close={()=>setForm(null)}/>}
  </div>;
}
