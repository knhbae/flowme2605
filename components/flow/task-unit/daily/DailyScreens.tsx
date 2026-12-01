import { useWorkspaceTasks } from '../use-workspace-tasks';
import { useMemo, useState, useSyncExternalStore } from 'react';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { completedGroups, finishedTasks, type FinishedItem } from '../../../../lib/flow/task-unit/compute/completed';
import { searchRows, searchMatcher } from '../../../../lib/flow/task-unit/compute/search';
import { TRASH_DAYS, retentionDays, showDeletedRepeat, trashRows, type TrashItem } from '../../../../lib/flow/task-unit/compute/trash';
import { groupTitle } from '../../../../lib/flow/task-unit/compute/workspace';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { lastOccurrence, nextOccurrence, repeatUnit, ruleLabel } from '../../../../lib/flow/task-unit/repeat/engine';
import { repeatHistory } from '../../../../lib/flow/task-unit/repeat/projection';
import { setOccurrence } from '../../../../lib/flow/task-unit/repeat/commands';
import { DailyDialog } from './DailyDialog';
import { useSendPhase } from '../today/use-send-phase';
import { sendNoticeText, startSendWatch, type SendWatch } from '../../../../lib/flow/task-unit/compute/send-watch';
import { highlightDailyTarget, type DailyTarget } from './daily-target';
import { memoSearch, MEMO_KIND_LABEL, type LabeledHit } from './memo-search';
import { openSaveStatus, usePreview } from '../today/preview-context';
import { useFlows } from '../flows/FlowContext';
import styles from './Daily.module.css';
export { highlightDailyTarget, type DailyTarget };

type SheetProps={store:TuStore;close:()=>void};
type Navigate={go:(target:DailyTarget)=>void};
export function SearchSheet({store,go,close}:SheetProps & Navigate) {
  const [query,setQuery]=useState('');
  const [visible,setVisible]=useState(40);
  const tasks=useWorkspaceTasks(store),folders=useSyncExternalStore(store.subscribe,store.getFolders,store.getFolders);
  const repeats=useSyncExternalStore(store.subscribe,store.getRepeats,store.getRepeats);
  const occurrences=useSyncExternalStore(store.subscribe,store.getOccurrences,store.getOccurrences);
  // 자세히·옮기기 v1 (10): preview accounts also find 하루 메모, 기록 and 끝낼 때 한 줄, each result labelled with its kind.
  const preview=usePreview();
  const dayMemos=useSyncExternalStore(store.subscribe,store.getDayMemos,store.getDayMemos);
  const notes=useSyncExternalStore(store.subscribe,store.getRecordNotes,store.getRecordNotes);
  const hits=useMemo(():LabeledHit[]=>{
    const rows=searchRows(tasks,folders,query);
    if(!query.trim())return rows;
    const matches=searchMatcher(query);
    const today=localToday(),history=repeatHistory(repeats,occurrences,today);
    for(const repeat of repeats){
      if(repeat.deleted_at || !(matches(repeat.title) || matches(repeat.memo??'')))continue;
      const schedule=history.schedule(repeat);
      const day=lastOccurrence(schedule,today)??nextOccurrence(schedule,today);
      if(!day)continue;
      rows.push({target:{kind:'repeat',id:repeat.id,day,unit:repeatUnit(repeat.rule),folderId:repeat.folder_id},
        title:repeat.title,detail:ruleLabel(repeat.rule),finished:false});
    }
    return preview?memoSearch(rows,query,{tasks,repeats,dayMemos,notes}):rows;
  },[tasks,folders,repeats,occurrences,query,preview,dayMemos,notes]);
  function choose(target:DailyTarget){close();go(target);}
  return <DailyDialog title="찾기" close={close}>
    <input data-daily-initial="" type="search" aria-label="찾을 말" placeholder={preview?'할 일, 폴더, 메모·하루 메모·기록 찾기':'할 일, 메모, 폴더 찾기'} value={query}
      onChange={event=>{setQuery(event.target.value);setVisible(40);}} onKeyDown={event=>{
        if(event.key==='Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode!==229 && hits[0]){event.preventDefault();choose(hits[0].target);}
      }}/>
    {query.trim() && <p role="status">{hits.length?hits.length+'개 찾았습니다.':'찾은 내용이 없습니다.'}</p>}
    {hits.slice(0,visible).map((hit,i)=><button type="button" key={(hit.kind??'')+hit.target.kind+hit.target.id+i} className={styles.hit}
      data-search-kind={hit.kind} onClick={()=>choose(hit.target)}>
      {hit.title}{hit.kind?<small><b className={styles.kind}>{MEMO_KIND_LABEL[hit.kind]}</b>{hit.detail.slice(MEMO_KIND_LABEL[hit.kind].length)}</small>:<small>{[hit.detail,hit.target.day && groupTitle(hit.target.unit,hit.target.day),hit.finished?'끝낸 일':hit.skipped?'안 하기로 한 일':null].filter(Boolean).join(' · ')}</small>}</button>)}
    {hits.length>visible && <button type="button" onClick={()=>setVisible(visible+40)}>결과 더 보기</button>}
  </DailyDialog>;
}
export function CompletedSheet({store,today,go,close}:SheetProps & Navigate & {today:string}) {
  const [period,setPeriod]=useState<'all'|'week'|'month'>('all'),[folder,setFolder]=useState(''),[menu,setMenu]=useState<string|null>(null);
  const [error,setError]=useState(false);
  const tasks=useWorkspaceTasks(store),folders=useSyncExternalStore(store.subscribe,store.getFolders,store.getFolders);
  const repeats=useSyncExternalStore(store.subscribe,store.getRepeats,store.getRepeats),occ=useSyncExternalStore(store.subscribe,store.getOccurrences,store.getOccurrences);
  const groups=useMemo(()=>{
    const items=finishedTasks(tasks),byId=new Map(repeats.map(r=>[r.id,r]));
    for(const occurrence of occ)if(!occurrence.deleted_at && occurrence.status==='done'){
      const repeat=byId.get(occurrence.repeat_id);
      items.push({title:occurrence.title_snapshot,doneDay:occurrence.done_on,repeatLabel:repeat?ruleLabel(repeat.rule):'반복',
        target:{kind:'repeat',id:occurrence.repeat_id,day:occurrence.day,unit:repeat?repeatUnit(repeat.rule):'day',folderId:repeat?.folder_id??null}});
    }
    return completedGroups(items,period,folder||null,today);
  },[tasks,repeats,occ,period,folder,today]);
  async function reopen(item:FinishedItem){
    setError(false);
    try{
      if(item.target.kind==='repeat'){
        const repeat=repeats.find(r=>r.id===item.target.id);
        if(!repeat || !item.target.day)throw Error('missing-repeat');
        await setOccurrence(store,repeat,item.target.day,{status:'open',percent:0,done_on:null});
      }else await store.setDone(item.target.id,false,today);
      setMenu(null);
    }catch{setError(true);}
  }
  return <DailyDialog title="끝낸 기록" close={close}>
    <div className={styles.filters}><label>기간 <select value={period} onChange={e=>setPeriod(e.target.value as typeof period)}>
      <option value="week">이번 주</option><option value="month">이번 달</option><option value="all">전체</option></select></label>
      <label>폴더 <select value={folder} onChange={e=>setFolder(e.target.value)}><option value="">모든 폴더</option>
        {folders.filter(f=>!f.deleted_at || groups.some(([,list])=>list.some(item=>item.target.folderId===f.id))).map(f=><option key={f.id} value={f.id}>{f.title}</option>)}</select></label></div>
    {!groups.length && <p>끝낸 일이 없습니다.</p>}
    {groups.map(([day,items])=><section key={day??'unknown'} className={styles.group}><h3>{day?(day.slice(0,4)!==today.slice(0,4)?day.slice(0,4)+'년 ':'')+groupTitle('day',day):'끝낸 날 모름'}</h3>
      {items.map(item=>{
        const id=item.target.kind+item.target.id+(item.target.day??'');
        return <div key={id} className={styles.row}><div><button type="button" onClick={()=>{close();go(item.target);}}>{item.title}</button>
          <small>{[folders.find(f=>f.id===item.target.folderId)?.title,item.repeatLabel].filter(Boolean).join(' · ')}</small></div>
          <button type="button" aria-label={item.title+' 메뉴'} aria-expanded={menu===id} onClick={()=>setMenu(menu===id?null:id)}>…</button>
          {menu===id && <button type="button" disabled={store.readOnly} onClick={()=>void reopen(item)}>안 끝낸 것으로 바꾸기</button>}</div>;
      })}</section>)}
    {error && <p role="alert">끝낸 표시를 바꾸지 못했습니다.</p>}
  </DailyDialog>;
}
/** 자세히·옮기기 v1 (10): the names preview accounts read (복구함 → 휴지통, 되살리기 → 복구, 그날의 메모 → 하루 메모). */
const TRASH_SAY:Record<string,string>={'되살렸습니다.':'복구했어요.','되살리지 못했습니다.':'복구하지 못했어요.',
  '30일이 지난 항목의 정리를 요청했습니다.':'30일이 지난 항목의 정리를 요청했어요.','정리를 요청하지 못했습니다.':'정리를 요청하지 못했어요.'};
/**
 * 설정 › 복구 (preview accounts): one place with three sections — 휴지통 (its list and 복구 here), 저장 안 된 글 (opens the
 * save-status sheet, where each held text is copied, saved again or let go) and 가져오기 취소한 Flow (opens the Flow list,
 * where each one is restored). Other accounts keep the 복구함 sheet as it was.
 */
export function TrashSheet({store,today,close}:SheetProps & {today:string}) {
  const preview=usePreview();
  return preview?<DailyDialog title="복구" close={close}><RecoveryPlace store={store} today={today} close={close}/></DailyDialog>
    :<DailyDialog title="복구함" close={close}><TrashList store={store} today={today} preview={false}/></DailyDialog>;
}
const noWaiting:readonly unknown[]=[];
function RecoveryPlace({store,today,close}:SheetProps & {today:string}) {
  const flows=useFlows();
  const held=useSyncExternalStore(store.subscribeStatus,store.getHeld,store.getHeld);
  const readWaiting=()=>store.waitingNotes?.() ?? noWaiting;
  const waiting=useSyncExternalStore(store.subscribeStatus,readWaiting,readWaiting);
  const unsaved=held.length+waiting.length+store.getDayMemoDrafts().length;
  const undone=flows?.imports.filter(item=>item.undone) ?? [];
  return <>
    <section className={styles.place} data-recovery-section="trash" aria-labelledby="tu-recovery-trash">
      <h3 id="tu-recovery-trash">휴지통</h3><p className={styles.placeNote}>지운 할 일·폴더·반복·하루 메모를 {TRASH_DAYS}일 동안 보관해요.</p>
      <TrashList store={store} today={today} preview/></section>
    <section className={styles.place} data-recovery-section="unsaved" aria-labelledby="tu-recovery-unsaved">
      <h3 id="tu-recovery-unsaved">저장 안 된 글</h3>
      <p className={styles.placeNote}>{unsaved?'저장하지 못해 이 기기에만 있는 글 '+unsaved+'개가 있어요.':'저장 안 된 글이 없어요.'}</p>
      {unsaved>0 && <button type="button" data-recovery-open="unsaved" onClick={()=>{close();openSaveStatus();}}>저장 안 된 글 보기</button>}</section>
    <section className={styles.place} data-recovery-section="imports" aria-labelledby="tu-recovery-imports">
      <h3 id="tu-recovery-imports">가져오기 취소한 Flow</h3>
      <p className={styles.placeNote}>{undone.length?'가져오기를 취소한 Flow '+undone.length+'개가 있어요. Flow 목록에서 다시 가져올 수 있어요.':'가져오기를 취소한 Flow가 없어요.'}</p>
      {undone.length>0 && flows && <button type="button" data-recovery-open="imports" onClick={()=>{close();flows.openLibrary();}}>가져오기 취소한 Flow 보기</button>}</section>
  </>;
}
function TrashList({store,today,preview}:{store:TuStore;today:string;preview:boolean}) {
  const [busy,setBusy]=useState<string|null>(null),[notice,setNotice]=useState('');
  const say=(text:string)=>preview?TRASH_SAY[text]??text:text;
  // 저장 믿음 (12/1, Codex FIX): 되살렸습니다 once the server has it (send-watch.ts).
  const [watch,setWatch]=useState<SendWatch|null>(null);
  const phase=useSendPhase(store,watch);
  const tasks=useWorkspaceTasks(store),folders=useSyncExternalStore(store.subscribe,store.getFolders,store.getFolders);
  const repeats=useSyncExternalStore(store.subscribe,store.getRepeats,store.getRepeats),memos=useSyncExternalStore(store.subscribe,store.getDayMemos,store.getDayMemos);
  const cutoff=Date.now()-TRASH_DAYS*86_400_000;
  const expiredCount=[tasks,folders,repeats,memos].reduce((n,rows)=>n+rows.filter(row=>row.deleted_at && Date.parse(row.deleted_at)<cutoff).length,0);
  const items=useMemo(()=>{
    const list:(Omit<TrashItem,'kind'> & {kind:TrashItem['kind']|'memo'})[]=trashRows(tasks,folders,today);
    for(const row of repeats)if(row.deleted_at && showDeletedRepeat(row) && retentionDays(row.deleted_at,today))list.push({id:row.id,kind:'repeat',title:row.title,deleted:row.deleted_at,remaining:retentionDays(row.deleted_at,today),family:[]});
    for(const row of memos)if(row.deleted_at && retentionDays(row.deleted_at,today))list.push({id:row.id,kind:'memo',title:row.body,deleted:row.deleted_at,remaining:retentionDays(row.deleted_at,today),family:[]});
    return list.sort((a,b)=>b.deleted.localeCompare(a.deleted));
  },[tasks,folders,repeats,memos,today]);
  async function restore(item:typeof items[number]){
    if(busy || store.readOnly)return;
    setBusy(item.id);setNotice('');setWatch(null);
    const next=startSendWatch(store,[item.id]);
    try{
      if(item.kind==='task')await store.restoreTasks([item.id]);
      if(item.kind==='folder')await store.restoreFolder(item.id);
      if(item.kind==='memo')await store.restoreDayMemo(item.id);
      if(item.kind==='repeat')await store.commitOps([{kind:'repeat.restore',id:item.id,at:Date.now(),opId:newOpId()}]);
      setNotice('되살렸습니다.');setWatch(next);
    }catch{setNotice('되살리지 못했습니다.');}finally{setBusy(null);}
  }
  return <>{!items.length && <p>{preview?'휴지통이 비어 있어요.':'되살릴 항목이 없습니다.'}</p>}
    {items.map(item=><div key={item.kind+item.id} className={styles.row} data-trash-item={item.kind}><div>{item.title}<small>
      {{folder:'폴더',task:'할 일',repeat:'반복',memo:preview?'하루 메모':'그날의 메모'}[item.kind]} · {item.remaining}일 남음</small></div>
      <button type="button" disabled={!!busy || store.readOnly} onClick={()=>void restore(item)}>{preview?'복구':'되살리기'}</button></div>)}
    {expiredCount>0 && !store.readOnly && <button type="button" disabled={!!busy} onClick={()=>{
      if(!window.confirm(preview?'30일이 지난 항목 '+expiredCount+'개를 정리할까요? 정리한 뒤에는 복구할 수 없어요.':'30일이 지난 항목 '+expiredCount+'개를 정리할까요? 정리한 뒤에는 되살릴 수 없습니다.'))return;
      setBusy('purge');setNotice('');setWatch(null);
      void store.purgeExpired().then(()=>setNotice('30일이 지난 항목의 정리를 요청했습니다.'),()=>setNotice('정리를 요청하지 못했습니다.')).finally(()=>setBusy(null));
    }}>30일이 지난 항목 정리</button>}
    {notice && <p role="status">{watch?sendNoticeText(phase,say(notice)):say(notice)}</p>}</>;
}
export function AccountSheet({store,displayName,saveName,signOut,close,erase}:SheetProps & {erase?:()=>void;displayName?:string;saveName?:(name:string)=>Promise<void>;signOut:()=>Promise<void>}) {
  const settings=useSyncExternalStore(store.subscribe,store.getSettings,store.getSettings);
  const unsent=useSyncExternalStore(store.subscribeStatus,store.getHasUnsent,store.getHasUnsent);
  const original=displayName??settings.displayName;
  const [draft,setDraft]=useState<string|null>(null),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState(false),[notice,setNotice]=useState('');
  const [watch,setWatch]=useState<SendWatch|null>(null);
  const phase=useSendPhase(store,watch);
  async function save(){
    const name=(draft??original).trim();
    if(busy || !name)return;
    setBusy(true);setNotice('');setWatch(null);
    // A saveName call answers from the server; the store's settings change goes on its way first.
    const next=saveName?null:startSendWatch(store,['account']);
    try{if(saveName)await saveName(name);else await store.updateSettings({displayName:name});setDraft(null);setNotice('표시 이름을 저장했습니다.');setWatch(next);}
    catch{setNotice('표시 이름을 저장하지 못했습니다.');}finally{setBusy(false);}
  }
  async function leave(){
    if(busy)return;
    if(!confirm && (store.getHasUnsent() || draft!==null && draft.trim()!==original)){setConfirm(true);return;}
    setBusy(true);
    try{await signOut();close();}catch{setConfirm(false);setBusy(false);setNotice('로그아웃하지 못했습니다.');}
  }
  return <DailyDialog title="계정" close={close}><form onSubmit={e=>{e.preventDefault();void save();}}>
    <label>표시 이름<input className={styles.name} maxLength={100} value={draft??original} disabled={store.readOnly || busy}
      onChange={e=>{setDraft(e.target.value);setConfirm(false);}}/></label>
    <button type="submit" disabled={store.readOnly || busy || !draft?.trim() || draft.trim()===original}>이름 저장</button>
    </form>{erase&&!confirm&&<button type="button" disabled={busy||store.readOnly} onClick={erase}>계정 지우기</button>}{confirm?<section><p role="alert">{unsent?'이 기기에 아직 보내지 못한 변경이 있습니다. ':draft!==null && draft.trim()!==original?'아직 저장하지 않은 표시 이름이 있습니다. ':''}로그아웃할까요?</p>
      <button type="button" disabled={busy} onClick={()=>setConfirm(false)}>계속 사용하기</button><button type="button" disabled={busy} onClick={()=>void leave()}>로그아웃하기</button></section>:
      <button type="button" disabled={busy} onClick={()=>void leave()}>로그아웃</button>}
    {notice && <p role="status">{watch?sendNoticeText(phase,notice):notice}</p>}</DailyDialog>;
}
