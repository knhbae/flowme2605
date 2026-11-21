import { useState } from 'react';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import styles from './TuToday.module.css';
import v4 from './TuTodayV4.module.css';
import { originalLink } from '../migration/client';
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

// today-v4 preview (V8-5/V8-6): a quick date row and four icon actions, then 더 보기 with the rest and 지우기 last in red.
export type QuickWhen='today'|'tomorrow'|'next-week'|'pick';
const svg=(d:React.ReactNode)=><svg viewBox="0 0 24 24" aria-hidden="true">{d}</svg>;
const icons={
  done:svg(<><circle cx="12" cy="12" r="8.5"/><path d="M8.2 12.3l2.6 2.6 5-5.4"/></>),
  progress:svg(<><path d="M4 19h16"/><path d="M7 15v-3M12 15V8M17 15V5"/></>),
  memo:svg(<><path d="M6 4.5h9l3.5 3.5v11.5H6z"/><path d="M9 11h6M9 14.5h6"/></>),
  child:svg(<><path d="M5 5.5h12"/><path d="M8 5.5v8.5a2 2 0 0 0 2 2h8"/><path d="M15.5 13.5L18 16l-2.5 2.5"/></>),
  bell:svg(<><path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5z"/><path d="M10 20.5h4"/></>),
  skip:svg(<><circle cx="12" cy="12" r="8"/><path d="M6.5 17.5l11-11"/></>),
  copy:svg(<><rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M5 15.5V6.5a2 2 0 0 1 2-2h8.5"/></>),
  folder:svg(<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>),
  move:svg(<><path d="M4 12h15"/><path d="M14 7l5 5-5 5"/></>),
  detach:svg(<><path d="M4 7h9M4 12h6"/><path d="M14 13l5 5M19 13l-5 5"/></>),
  original:svg(<><path d="M5 4.5h14v15H5z"/><path d="M8.5 9h7M8.5 12.5h7M8.5 16h4"/></>),
  below:svg(<><path d="M4 6h16"/><path d="M4 11h9"/><path d="M17 13v7M13.5 16.5h7"/></>),
  trash:svg(<><path d="M5 7h14"/><path d="M9.5 7V5h5v2"/><path d="M7 7l1 12.5h8L17 7"/></>),
};
export function LineMenuV4({task,choose,when,close,imported=false,today,nextWeek,dayLabel}:{
  task:TuTask;choose:(action:MenuAction|'done'|'below')=>void;when:(quick:QuickWhen)=>void;close:()=>void;imported?:boolean;
  today:string;nextWeek:string;dayLabel:string;
}){
  // Two levels: the first holds the date row and the four frequent actions, 더 보기 holds the rest with 지우기 last.
  const [more,setMore]=useState(false);
  const original=originalLink(task.origin);
  const root=!task.parent_id,done=task.status==='done';
  const tomorrow=new Date(today+'T12:00:00Z');tomorrow.setUTCDate(tomorrow.getUTCDate()+1);
  const tomorrowDay=tomorrow.toISOString().slice(0,10);
  const quick:[QuickWhen,string,boolean][]=[['today','오늘',task.do_unit==='day'&&task.do_date===today],['tomorrow','내일',task.do_unit==='day'&&task.do_date===tomorrowDay],
    ['next-week','다음 주',task.do_unit==='week'&&task.do_date===nextWeek],['pick','날짜 정하기',false]];
  const icon=(action:MenuAction|'done'|'below',label:React.ReactNode,glyph:React.ReactNode,extra:{pressed?:boolean;disabled?:boolean;main?:boolean}={})=>
    <button type="button" className={extra.main?v4.main:undefined} aria-pressed={extra.pressed} disabled={extra.disabled} onClick={()=>choose(action)}>
      <span className={v4.ico}>{glyph}</span>{label}</button>;
  const item=(action:MenuAction,label:string,glyph:React.ReactNode,extra:{sub?:string;disabled?:boolean}={})=>
    <button type="button" disabled={extra.disabled} onClick={()=>choose(action)}>{glyph}<span>{label}</span>{extra.sub&&<span className={v4.sub}>{extra.sub}</span>}</button>;
  const notify=!!task.do_time && root;
  return <div className={styles.overlay} onClick={close}><section className={styles.sheet+' '+v4.menu} role="dialog" aria-modal="true"
    aria-label={more?'할 일 메뉴 더 보기':'할 일 메뉴'} data-tu-menu-level={more?'2':'1'} onClick={e=>e.stopPropagation()}>
    {!more?<>
      <div className={v4.menuTop}><h2>{task.title}</h2><button type="button" onClick={close}>닫기</button></div>
      <div className={v4.menuMeta}>{dayLabel}</div>
      {root && <><div className={v4.qlabel} id="tu-v4-quick">날짜 바꾸기</div>
        <div className={v4.qd} role="group" aria-labelledby="tu-v4-quick">{quick.map(([key,label,on])=>
          <button type="button" key={key} aria-pressed={key==='pick'?undefined:on} onClick={()=>when(key)}>{label}</button>)}</div></>}
      <div className={v4.ig}>
        {icon('done',done?'끝냄 취소':'끝냄',icons.done,{pressed:done,main:true})}
        {icon('progress','진행률',icons.progress)}
        {icon('memo',task.memo?'메모 고치기':'메모',icons.memo)}
        {icon('below',<>아래에 할 일<br/>추가</>,icons.below)}
      </div>
      <button type="button" className={v4.moreRow} onClick={()=>setMore(true)}><span>더 보기 ›</span><span className={v4.sub}>하위 할 일, 알림, 복사, 지우기 …</span></button>
    </>:<>
      <div className={v4.menuBack}><button type="button" onClick={()=>setMore(false)}>‹ 뒤로</button><b>더 보기</b><span>{task.title}</span></div>
      <div className={v4.ls}>
        {root && item('child','하위 할 일 추가',icons.child)}
        {item('notify',notify&&task.notify_off?'알림 받기':notify?'이 일은 알리지 않기':'알림',icons.bell,{disabled:!notify,sub:notify?undefined:'시간을 정한 일만'})}
        {item('skip',task.status==='skipped'?'다시 하기':'안 하기',icons.skip)}
        {root && item('copy','복사',icons.copy)}
        {task.parent_id?item('detach','따로 떼어 내기',icons.detach):!imported && !task.origin && item('folder','폴더로 만들기',icons.folder)}
        {root && item('move','옮기기',icons.move,{sub:'다른 폴더로'})}
        {original&&<a href={original}>{icons.original}예전 글에서 보기</a>}
      </div>
      <div className={v4.ls+' '+v4.del}>{item('delete','지우기',icons.trash)}</div>
    </>}
  </section></div>;
}
