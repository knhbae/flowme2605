import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { placePopover, type PopoverPlace } from '../../../../lib/flow/task-unit/compute/wide-layout';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import styles from './TuToday.module.css';
import v4 from './TuTodayV4.module.css';
import { originalLink } from '../migration/client';
import { SheetHead, useSheetClose } from './SheetShell';
export type MenuAction='move'|'copy'|'child'|'memo'|'progress'|'skip'|'folder'|'delete'|'detach'|'notify';
export function LineMenu({task,choose,close,imported=false}:{
  task:TuTask;choose:(action:MenuAction)=>void;close:()=>void;imported?:boolean;
}){
  const original=originalLink(task.origin);
  const button=(action:MenuAction,label:string)=><button type="button" onClick={()=>choose(action)}>{label}</button>;
  return <div className={styles.overlay} onClick={close}><section className={styles.sheet} role="dialog" aria-modal="true"
    aria-label="할 일 메뉴" onClick={e=>e.stopPropagation()}>
    <h2>{task.title}</h2>
    {!task.parent_id && <>{button('move','옮기기')}{button('copy','복사')}{button('child','하위 할 일 추가')}</>}
    {button('memo',task.memo?'메모 고치기':'메모 추가')}{button('progress','진행률')}
    {button('skip',task.status==='skipped'?'다시 하기':'안 하기')}
    {task.parent_id?button('detach','따로 떼어 내기'):!imported && !task.origin && button('folder','폴더로 만들기')}
    {task.do_time && !task.parent_id && button('notify',task.notify_off?'알림 받기':'이 일은 알리지 않기')}
    {original&&<a href={original}>예전 글에서 보기</a>}{button('delete','지우기')}<button type="button" onClick={close}>닫기</button>
  </section></div>;
}

// 시간표 v5 (item 5): one extra first row a caller outside TaskActions hangs on the next menu of one task (the phone timetable's
// '오늘 빈 시간에 놓기'). Unset, nothing changes; the menu that showed it clears it when it closes.
export type MenuTop={id:string;render:(close:()=>void)=>React.ReactNode};
let menuTop:MenuTop|null=null;const topSubs=new Set<()=>void>();
export function setMenuTop(next:MenuTop|null){menuTop=next;topSubs.forEach(f=>f());}
const subscribeTop=(f:()=>void)=>{topSubs.add(f);return ()=>{topSubs.delete(f);};};
const readTop=()=>menuTop;

// today-v4 preview (V10-6/V10-7): a quick date row and four tiles, then 더 보기 with the rest and 지우기 last in red.
export type QuickWhen='today'|'tomorrow'|'next-week'|'pick';
const svg=(d:React.ReactNode)=><svg viewBox="0 0 24 24" aria-hidden="true">{d}</svg>;
// Two-tone icons (V10-6/7): a faint fill (class f) under the outline.
const FOLDER='M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z';
const icons={
  done:svg(<><circle className={v4.f} cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.7 2.7 5.3-5.6"/></>),
  progress:svg(<><circle cx="12" cy="12" r="9"/><path className={v4.half} d="M12 3a9 9 0 0 1 0 18z"/></>),
  memo:svg(<><path className={v4.f} d="M5.5 3.5h9l4 4v13h-13z"/><path d="M5.5 3.5h9l4 4v13h-13z"/><path d="M8.5 11h7M8.5 14.5h7M8.5 18h4"/></>),
  below:svg(<><rect className={v4.f} x="3.5" y="4" width="17" height="6.5" rx="2"/><rect x="3.5" y="4" width="17" height="6.5" rx="2"/><path d="M12 14v6.5M8.8 17.2h6.4"/></>),
  child:svg(<><rect className={v4.f} x="9" y="13" width="11.5" height="6.5" rx="2"/><path d="M5 4v8.5a3 3 0 0 0 3 3h1"/><rect x="9" y="13" width="11.5" height="6.5" rx="2"/></>),
  bell:svg(<><path className={v4.f} d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5z"/><path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5z"/><path d="M10 20.5a2 2 0 0 0 4 0"/></>),
  skip:svg(<><circle className={v4.f} cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="9"/><path d="M6 18L18 6"/></>),
  copy:svg(<><rect className={v4.f} x="8.5" y="8.5" width="11" height="11" rx="2"/><rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/></>),
  folder:svg(<><path className={v4.f} d={FOLDER}/><path d={FOLDER}/><path d="M12 11v5M9.5 13.5h5"/></>),
  move:svg(<><path className={v4.f} d={FOLDER}/><path d={FOLDER}/><path d="M9 13.5h6M12.8 11.2l2.3 2.3-2.3 2.3"/></>),
  detach:svg(<><path d="M4 7h9M4 12h6"/><path d="M14 13l5 5M19 13l-5 5"/></>),
  original:svg(<><path className={v4.f} d="M5 4.5h14v15H5z"/><path d="M5 4.5h14v15H5z"/><path d="M8.5 9h7M8.5 12.5h7M8.5 16h4"/></>),
  cont:svg(<><path d="M5 6v6a4 4 0 0 0 4 4h9"/><path d="M15 12.5l3.5 3.5-3.5 3.5"/></>),
  trash:svg(<><path className={v4.f} d="M6.5 7l1 13h9l1-13z"/><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/></>),
};
export function LineMenuV4({task,choose,when,close,imported=false,today,nextWeek,dayLabel,continueNote=null,anchor=null,pastNote,recordRow,ongoing=null}:{
  task:TuTask;choose:(action:MenuAction|'done'|'below'|'detail'|'continue'|'ongoing')=>void;when:(quick:QuickWhen)=>void;close:()=>void;imported?:boolean;
  today:string;nextWeek:string;dayLabel:string;
  /** 다른 날 이어 하기 (정리 v1): "40%까지" · "120/300쪽까지" for a task with a record; null hides it (compute/task-detail continueNote). */
  continueNote?:string|null;
  /** V12-3: opened from the past view: a note and a link to 밀린 일 instead of the date row. */
  pastNote?:()=>void;
  /** Wide screens (V10-9): the row the menu belongs to; the menu opens right under it, inside its column. */
  anchor?:Element|null;
  /** 기록 종류 v3: "여기까지 하고 끝내기 (3/8잔)" for a goal or 진행률 task not ended (loaded with the record parts). */
  recordRow?:React.ReactNode;
  /** '하는 중' 1단계 (mockup ①): the 하는 중으로 row and its note; null hides it (switch off, a subtask, not open, already 하는 중). */
  ongoing?:string|null;
}){
  // Two levels: the first holds the date row and the four frequent actions, 더 보기 holds the rest with 지우기 last.
  const [more,setMore]=useState(false);
  const original=originalLink(task.origin);
  const root=!task.parent_id,done=task.status==='done';
  const tomorrow=new Date(today+'T12:00:00Z');tomorrow.setUTCDate(tomorrow.getUTCDate()+1);
  const tomorrowDay=tomorrow.toISOString().slice(0,10);
  const quick:[QuickWhen,string,boolean][]=[['today','오늘',task.do_unit==='day'&&task.do_date===today],['tomorrow','내일',task.do_unit==='day'&&task.do_date===tomorrowDay],
    ['next-week','다음 주',task.do_unit==='week'&&task.do_date===nextWeek],['pick','날짜 고르기',false]];
  // Icon and label share one tile (review: no label outside the tile).
  const tile=(action:MenuAction|'done'|'below'|'detail'|'continue',label:React.ReactNode,glyph:React.ReactNode,extra:{pressed?:boolean;disabled?:boolean}={})=>
    <button type="button" aria-pressed={extra.pressed} disabled={extra.disabled} onClick={()=>choose(action)}>
      <span className={v4.ico}>{glyph}</span><span className={v4.tlb}>{label}</span></button>;
  const item=(action:MenuAction,label:string,glyph:React.ReactNode,extra:{sub?:string;disabled?:boolean;dim?:boolean}={})=>
    <button type="button" disabled={extra.disabled} data-dim={extra.dim||undefined} onClick={()=>choose(action)}><span className={v4.ti}>{glyph}</span><span>{label}</span>{extra.sub&&<span className={v4.sub}>{extra.sub}</span>}</button>;
  const notify=!!task.do_time && root;
  const box=useRef<HTMLElement>(null),[place,setPlace]=useState<PopoverPlace|null>(null);
  const pop=!!anchor;
  const slot=useSyncExternalStore(subscribeTop,readTop,readTop),top=slot && slot.id===task.id?slot:null;
  useEffect(()=>top?()=>{if(menuTop===top)setMenuTop(null);}:undefined,[top]);
  // Parts rules v1.3 (2-1): the shared shell; TaskActions already closes this menu on Esc.
  useSheetClose(close,box,{escape:false});
  useLayoutEffect(()=>{
    const row=anchor instanceof HTMLElement && anchor.isConnected?anchor:null,el=box.current;
    if(!row || !el){setPlace(null);return;}
    const fit=()=>{const r=(row.firstElementChild??row).getBoundingClientRect(),col=(row.closest('[data-tu-pane]')??document.documentElement).getBoundingClientRect();
      setPlace(placePopover(r,col,window.innerHeight,el.scrollHeight));};
    fit();
    window.addEventListener('resize',fit);document.addEventListener('scroll',fit,true);
    return ()=>{window.removeEventListener('resize',fit);document.removeEventListener('scroll',fit,true);};
  },[anchor,more]);
  return <div className={styles.overlay+(pop?' '+v4.popScrim:'')} onClick={close}><section ref={box} className={styles.sheet+' '+v4.menu+(pop?' '+v4.pop:'')} role="dialog" aria-modal="true" data-v4-sheet="menu"
    style={pop?place?{top:place.top,left:place.left,width:place.width,maxHeight:place.maxHeight}:{opacity:0}:undefined} data-v4-pop={pop?place?.side??'below':undefined}
    aria-label={more?'할 일 메뉴 더 보기':'할 일 메뉴'} data-tu-menu-level={more?'2':'1'} onClick={e=>e.stopPropagation()}>
    {!more?<>
      <div className={v4.menuTop}><SheetHead title={task.title} close={close}/></div>
      <div className={v4.menuMeta}>{dayLabel}</div>
      {top?.render(close)}
      {/* V12-6: 자세히 is the first item (the row's status text opens nothing; a long press on the line opens it too). */}
      <button type="button" className={v4.detailRow+' '+v4.detailFirst} data-v4-detail="" onClick={()=>choose('detail')}><span className={v4.ti}>{icons.memo}</span><span>자세히</span><span className={v4.sub} aria-hidden="true">›</span></button>
      {root && pastNote && <p className={v4.pastNote} data-v4-past-note="">날짜는 밀린 일에서 바꿉니다. <button type="button" onClick={pastNote}>밀린 일 열기 ›</button></p>}
      {root && !pastNote && <><div className={v4.qlabel} id="tu-v4-quick">날짜 바꾸기</div>
        <div className={v4.qd} role="group" aria-labelledby="tu-v4-quick">{quick.map(([key,label,on])=>
          <button type="button" key={key} aria-pressed={key==='pick'?undefined:on} onClick={()=>when(key)}>{label}</button>)}</div></>}
      <div className={v4.tiles}>
        {tile('done',done?'끝냄 취소':'끝냄',icons.done,{pressed:done})}
        {tile('progress','기록 바꾸기',icons.progress)}
        {tile('memo',task.memo?'메모 고치기':'메모',icons.memo)}
        {/* calendar-v1 K2: a past day's write line already adds below, so its … menu leaves this out. */}
        {!pastNote && tile('below','아래에 할 일 추가',icons.below)}
      </div>
      {/* 정리 v1: a task with a record (진행률 · 횟수 · 시간 · 양) on today or an earlier day continues on another day. */}
      {continueNote&&<button type="button" className={v4.detailRow} data-v4-continue="" onClick={()=>choose('continue')}><span className={v4.ti}>{icons.cont}</span>
        <span>다른 날 이어 하기</span><span className={v4.sub}>{continueNote}</span></button>}
      {recordRow}
      {ongoing&&<button type="button" className={v4.detailRow} data-v4-to-ongoing="" onClick={()=>choose('ongoing')}><span className={v4.ti}>{icons.progress}</span>
        <span>하는 중으로</span><span className={v4.sub}>{ongoing}</span></button>}
      <button type="button" className={v4.moreRow} onClick={()=>setMore(true)}><span>더 보기 ›</span><span className={v4.sub}>하위 할 일, 알림, 복사, 지우기 …</span></button>
    </>:<>
      <div className={v4.menuTop}><div className={v4.shGrab} aria-hidden="true"/></div>
      <div className={v4.menuBack}><button type="button" onClick={()=>setMore(false)}>‹ 뒤로</button><b>더 보기</b><span>{task.title}</span>
        <button type="button" className={v4.shX} aria-label="닫기" data-v4-sheet-x="" onClick={close}>✕</button></div>
      <div className={v4.ls}>
        {root && item('child','하위 할 일 추가',icons.child)}
        {/* Without a time it looks off but still answers: a short notice offers to set a time. */}
        {item('notify',notify&&task.notify_off?'알림 받기':notify?'이 일은 알리지 않기':'알림',icons.bell,{disabled:!root,dim:root&&!notify,sub:notify?undefined:'시간을 정한 일만'})}
        {item('skip',task.status==='skipped'?'다시 하기':'안 하기',icons.skip)}
        {root && item('copy','복사',icons.copy)}
        {task.parent_id?item('detach','따로 떼어 내기',icons.detach):!imported && !task.origin && item('folder','폴더로 만들기',icons.folder)}
        {root && item('move','옮기기',icons.move,{sub:'다른 폴더로'})}
        {original&&<a href={original}><span className={v4.ti}>{icons.original}</span>예전 글에서 보기</a>}
      </div>
      <div className={v4.ls+' '+v4.del}>{item('delete','지우기',icons.trash)}</div>
    </>}
  </section></div>;
}
