import { useWorkspaceTasks } from '../use-workspace-tasks';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { type FinishedItem } from '../../../../lib/flow/task-unit/compute/completed';
import { completedHistoryGroups, pastFilterFolders } from '../../../../lib/flow/task-unit/compute/past-days';
import { TRASH_DAYS, nextTrashChange, trashExpired, deletedWithFolder, retentionDays, showDeletedRepeat, trashRows, type TrashItem } from '../../../../lib/flow/task-unit/compute/trash';
import { groupTitle } from '../../../../lib/flow/task-unit/compute/workspace';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { setOccurrence } from '../../../../lib/flow/task-unit/repeat/commands';
import { DailyDialog } from './DailyDialog';
import { useSendPhase } from '../today/use-send-phase';
import { sendNoticeText, startSendWatch, type SendWatch } from '../../../../lib/flow/task-unit/compute/send-watch';
import { highlightDailyTarget, type DailyTarget } from './daily-target';
import { restoreTogether } from './trash-batch';
import { buildMemoIndex, sheetSearch, MEMO_KIND_LABEL, type LabeledHit, type MemoIndex } from './memo-search';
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
  // 자세히·옮기기 v1 (10): 하루 메모, 그날 메모, 이번만 메모, 기록 and 끝낼 때 한 줄 are found too, each result labelled with its kind
  // (every account since next12). The memo texts are decomposed once per data change, while the sheet sits open (idle), so
  // a key press only scans them; a letter typed before that builds it then.
  const dayMemos=useSyncExternalStore(store.subscribe,store.getDayMemos,store.getDayMemos);
  const notes=useSyncExternalStore(store.subscribe,store.getRecordNotes,store.getRecordNotes);
  const memoIndex=useMemo(()=>{
    let built:MemoIndex|null=null;
    return ()=>built??=buildMemoIndex({tasks,repeats,dayMemos,notes,occurrences,dayRecords:tasks.flatMap(t=>store.getDayRecords(t.id))});
  },[tasks,repeats,dayMemos,notes,occurrences,store]);
  useEffect(()=>{
    if(typeof window.requestIdleCallback==='function'){const id=window.requestIdleCallback(()=>{memoIndex();});return ()=>window.cancelIdleCallback(id);}
    const id=window.setTimeout(()=>{memoIndex();},50);return ()=>window.clearTimeout(id);
  },[memoIndex]);
  const hits=useMemo(():LabeledHit[]=>sheetSearch(query,{tasks,folders,repeats,occurrences,dayMemos,notes,today:localToday()},query.trim()?memoIndex():null),
    [tasks,folders,repeats,occurrences,dayMemos,notes,query,memoIndex]);
  function choose(target:DailyTarget){close();go(target);}
  return <DailyDialog title="찾기" close={close}>
    <input data-daily-initial="" type="search" aria-label="찾을 말" placeholder="할 일, 폴더, 메모, 기록 찾기" value={query}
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
  const groups=useMemo(()=>completedHistoryGroups({tasks,repeats,occurrences:occ,period,folderId:folder||null,today}),[tasks,repeats,occ,period,folder,today]);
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
        {pastFilterFolders(folders,groups).map(f=><option key={f.id} value={f.id}>{f.title}</option>)}</select></label></div>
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
const expiredLabel=`만 ${TRASH_DAYS}일이 지난 항목`;
const TRASH_SAY:Record<string,string>={'되살렸습니다.':'복구했어요.','되살리지 못했습니다.':'복구하지 못했어요.',
  '정리를 요청하지 못했습니다.':'정리를 요청하지 못했어요.'};
/**
 * 설정 › 복구 (preview accounts): one place with three sections — 휴지통 (its list and 복구 here), 저장 안 된 글 (opens the
 * save-status sheet, where each held text is copied, saved again or let go) and 가져오기 취소한 Flow (opens the Flow list,
 * where each one is restored). Other accounts keep the 복구함 sheet as it was.
 */
export function TrashSheet({store,close}:SheetProps) {
  const preview=usePreview();
  return preview?<DailyDialog title="복구" close={close}><RecoveryPlace store={store} close={close}/></DailyDialog>
    :<DailyDialog title="복구함" close={close}><TrashList store={store} preview={false}/></DailyDialog>;
}
const noWaiting:readonly unknown[]=[];
function RecoveryPlace({store,close}:SheetProps) {
  const flows=useFlows();
  const held=useSyncExternalStore(store.subscribeStatus,store.getHeld,store.getHeld);
  const readWaiting=()=>store.waitingNotes?.() ?? noWaiting;
  const waiting=useSyncExternalStore(store.subscribeStatus,readWaiting,readWaiting);
  const unsaved=held.length+waiting.length+store.getDayMemoDrafts().length;
  const undone=flows?.imports.filter(item=>item.undone) ?? [];
  return <>
    <section className={styles.place} data-recovery-section="trash" aria-labelledby="tu-recovery-trash">
      <h3 id="tu-recovery-trash">휴지통</h3><p className={styles.placeNote}>할 일·폴더·반복·하루 메모는 지운 시각부터 {TRASH_DAYS}일 동안 복구할 수 있어요.</p>
      <TrashList store={store} preview/></section>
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
function TrashList({store,preview}:{store:TuStore;preview:boolean}) {
  const [busy,setBusy]=useState<string|null>(null),[notice,setNotice]=useState('');
  const say=(text:string)=>preview?TRASH_SAY[text]??text:text;
  // 저장 믿음 (12/1, Codex FIX): 되살렸습니다 once the server has it (send-watch.ts).
  const [watch,setWatch]=useState<SendWatch|null>(null);
  const phase=useSendPhase(store,watch);
  const tasks=useWorkspaceTasks(store),folders=useSyncExternalStore(store.subscribe,store.getFolders,store.getFolders);
  const repeats=useSyncExternalStore(store.subscribe,store.getRepeats,store.getRepeats),memos=useSyncExternalStore(store.subscribe,store.getDayMemos,store.getDayMemos);
  const [,refresh]=useState(0);
  const now=Date.now();
  const expiredCount=[tasks,folders,repeats,memos].reduce((n,rows)=>n+rows.filter(row=>row.deleted_at && trashExpired(row.deleted_at,now)).length,0);
  const items:(Omit<TrashItem,'kind'> & {kind:TrashItem['kind']|'memo'})[]=trashRows(tasks,folders,now);
  for(const row of repeats)if(row.deleted_at && showDeletedRepeat(row) && !deletedWithFolder(row,folders)){
    const remaining=retentionDays(row.deleted_at,now);
    if(remaining)items.push({id:row.id,kind:'repeat',title:row.title,deleted:row.deleted_at,remaining,family:[]});
  }
  for(const row of memos)if(row.deleted_at){
    const remaining=retentionDays(row.deleted_at,now);
    if(remaining)items.push({id:row.id,kind:'memo',title:row.body,deleted:row.deleted_at,remaining,family:[]});
  }
  items.sort((a,b)=>b.deleted.localeCompare(a.deleted));
  const next=items.reduce((at,item)=>Math.min(at,nextTrashChange(item)),Infinity);
  useEffect(()=>{
    const update=()=>refresh(n=>n+1);
    const timer=Number.isFinite(next)?window.setTimeout(update,Math.max(1,Math.min(next-Date.now(),86_400_000))):undefined;
    document.addEventListener('visibilitychange',update);
    return ()=>{window.clearTimeout(timer);document.removeEventListener('visibilitychange',update);};
  },[next,now]);
  async function restore(item:typeof items[number]){
    if(busy || store.readOnly)return;
    setBusy(item.id);setNotice('');setWatch(null);
    // 12/8 Codex QA P2-1: a task comes back with the others deleted with it (its deleteBatch), e.g. one paste's 되돌리기.
    const ids=item.kind==='task'?restoreTogether(items,id=>store.getTask(id),item.id):[item.id];
    const next=startSendWatch(store,ids);
    try{
      if(item.kind==='task')await store.restoreTasks(ids);
      if(item.kind==='folder')await store.restoreFolder(item.id);
      if(item.kind==='memo')await store.restoreDayMemo(item.id);
      if(item.kind==='repeat')await store.commitOps([{kind:'repeat.restore',id:item.id,at:Date.now(),opId:newOpId()}]);
      setNotice(ids.length>1?(preview?ids.length+'개 함께 복구했어요.':ids.length+'개를 함께 되살렸습니다.'):'되살렸습니다.');setWatch(next);
    }catch{setNotice('되살리지 못했습니다.');}finally{setBusy(null);}
  }
  return <>{!items.length && <p>{preview?'휴지통이 비어 있어요.':'되살릴 항목이 없습니다.'}</p>}
    {items.map(item=><div key={item.kind+item.id} className={styles.row} data-trash-item={item.kind}><div>{item.title}<small>
      {{folder:'폴더',task:'할 일',repeat:'반복',memo:preview?'하루 메모':'그날의 메모'}[item.kind]} · {item.remaining}일 남음</small></div>
      <button type="button" disabled={!!busy || store.readOnly} onClick={()=>void restore(item)}>{preview?'복구':'되살리기'}</button></div>)}
    {expiredCount>0 && !store.readOnly && <button type="button" disabled={!!busy} onClick={()=>{
      const warning=preview?'정리한 뒤에는 복구할 수 없어요.':'정리한 뒤에는 되살릴 수 없습니다.';
      if(!window.confirm(expiredLabel+' '+expiredCount+'개를 정리할까요? '+warning))return;
      setBusy('purge');setNotice('');setWatch(null);
      void store.purgeExpired().then(()=>setNotice(expiredLabel+(preview?'의 정리를 요청했어요.':'의 정리를 요청했습니다.')),()=>setNotice('정리를 요청하지 못했습니다.')).finally(()=>setBusy(null));
    }}>{expiredLabel} 정리</button>}
    {notice && <p role="status">{watch?sendNoticeText(phase,say(notice)):say(notice)}</p>}</>;
}
// 메뉴 3차 O1 (MENU-PLAN-v2, 12/11): 표시 이름 is gone from 계정 — no screen reads it. The setting itself stays in the account.
export function AccountSheet({store,signOut,close,erase}:SheetProps & {erase?:()=>void;signOut:()=>Promise<void>}) {
  const unsent=useSyncExternalStore(store.subscribeStatus,store.getHasUnsent,store.getHasUnsent);
  const [busy,setBusy]=useState(false),[confirm,setConfirm]=useState(false),[notice,setNotice]=useState('');
  async function leave(){
    if(busy)return;
    if(!confirm && store.getHasUnsent()){setConfirm(true);return;}
    setBusy(true);
    try{await signOut();close();}catch{setConfirm(false);setBusy(false);setNotice('로그아웃하지 못했습니다.');}
  }
  return <DailyDialog title="계정" close={close}>{erase&&!confirm&&<button type="button" disabled={busy||store.readOnly} onClick={erase}>계정 지우기</button>}{confirm?<section><p role="alert">{unsent?'이 기기에 아직 보내지 못한 변경이 있습니다. ':''}로그아웃할까요?</p>
      <button type="button" disabled={busy} onClick={()=>setConfirm(false)}>계속 사용하기</button><button type="button" disabled={busy} onClick={()=>void leave()}>로그아웃하기</button></section>:
      <button type="button" disabled={busy} onClick={()=>void leave()}>로그아웃</button>}
    {notice && <p role="status">{notice}</p>}</DailyDialog>;
}
