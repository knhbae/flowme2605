import { useRef, useState } from 'react';
import { notificationPlan,type NotificationPreferences,type NoticePreview,type NoticeRow } from '../../../../lib/flow/task-unit/compute/notification-plan';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import styles from './Settings.module.css';
import { usePreview } from '../today/preview-context';
import { SheetHead, useSheetClose } from '../today/SheetShell';
import { MorningPush } from './MorningPush';
import type { PushCall } from './push-client';

// 12/1 감사 6절 1·2·14: what this sheet sets is only what is really sent. The one notice FlowMe sends today is the morning
// summary at 08:00 (server push, MorningPush): its switch is this device's only switch (the old '이 기기에서 알림 받기' box
// changed a local value nothing read, so turning it off left the push on). The account's times, 시각 있는 할 일 and 저녁
// are kept for later and marked 준비 중; the preview says it is a plan, and that the morning summary keeps its own 8시 count.
export const NOTIFY_NOT_SENT='아래 설정은 저장해 두지만 아직 알림을 보내지 않아요.';
export const NOTIFY_ONLY_MORNING='지금 실제로 오는 알림은 위의 아침 요약 하나예요. 설정한 시각과 상관없이 오전 8시에 그때의 오늘 할 일과 마감을 세어 보내요.';
export const NOTIFY_DEVICE_LATER='이 기기로 알림을 보내는 기능은 아직 준비 중이에요.';
type Props={store:TuStore;owner:string;day:string;rows:readonly NoticeRow[];overdue:number;close:()=>void;open:(item:NoticePreview)=>void;
  /** today-v4 preview (step 1, 11/23): the server-sent morning summary switch. */
  push?:PushCall};
export function NotificationSettings({store,day,rows,overdue,close,open,push}:Props){
  const v4=usePreview();
  // Parts rules v1.3 (2-1): the shared head, scrim and swipe down in the preview (TuToday closes this sheet on Esc).
  const box=useRef<HTMLFormElement>(null);
  useSheetClose(close,box,{escape:false});
  const [opened]=useState<NotificationPreferences>(()=>({...store.getSettings().notifications}));
  const [prefs,setPrefs]=useState(opened);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const pushHere=!!(v4&&push);
  // B 1단계: time blocks today get their timed notices in the plan too (app plan only).
  const preview=notificationPlan(day,rows,overdue,prefs,store.getTimeBlocks?.()??[]);
  function change<K extends keyof NotificationPreferences>(key:K,value:NotificationPreferences[K]){setPrefs(old=>({...old,[key]:value}));}
  async function save(event:React.FormEvent){
    event.preventDefault();if(busy||store.readOnly)return;setBusy(true);setError('');
    try{
      const patch=Object.fromEntries((Object.keys(prefs) as (keyof NotificationPreferences)[])
        .filter(key=>prefs[key]!==opened[key]).map(key=>[key,prefs[key]]));
      if(Object.keys(patch).length)await store.updateSettings({notifications:patch});
      close();
    }catch{setError('알림 설정을 저장하지 못했습니다. 고른 값을 확인하고 다시 시도해 주세요.');}
    finally{setBusy(false);}
  }
  const toggle=(key:'morning'|'timed'|'evening'|'quiet',label:string)=><label><input type="checkbox" checked={prefs[key]} onChange={e=>change(key,e.target.checked)}/>{label}</label>;
  const clock=(key:'morningTime'|'eveningTime'|'quietFrom'|'quietTo',label:string,accessible=label)=><label>{label}<input type="time" aria-label={accessible} required value={prefs[key]} onChange={e=>change(key,e.target.value)}/></label>;
  const leadChoices=[5,10,30,60];
  return <div className={styles.overlay} data-v4-scrim={v4?'':undefined} onClick={v4?close:undefined}><form ref={box} role="dialog" aria-modal="true" aria-label="알림" className={styles.sheet} data-v4-sheet={v4?'form':undefined} onClick={e=>e.stopPropagation()} onSubmit={save}>
    {v4?<SheetHead title="알림" close={close}/>:<h2>알림</h2>}
    {pushHere&&push?<MorningPush call={push} readOnly={store.readOnly}/>:<p data-tu-notify-device="">{NOTIFY_DEVICE_LATER}</p>}
    <fieldset disabled={store.readOnly||busy} data-tu-notify-later=""><legend>앞으로 보낼 알림 · 준비 중</legend>
      <p>{NOTIFY_NOT_SENT}{pushHere?' '+NOTIFY_ONLY_MORNING:''}</p>
      {toggle('morning','아침 요약 (시각 고르기)')}{prefs.morning&&clock('morningTime','시각','아침 요약 시각')}
      {toggle('timed','시간이 정해진 할 일')}{prefs.timed&&<label>미리 알릴 시간<select value={prefs.leadMinutes} onChange={e=>change('leadMinutes',Number(e.target.value))}>
        {!leadChoices.includes(prefs.leadMinutes)&&<option disabled value={prefs.leadMinutes}>{prefs.leadMinutes?prefs.leadMinutes+'분 전':'시작할 때'}</option>}
        {leadChoices.map(m=><option key={m} value={m}>{m===60?'1시간 전':m+'분 전'}</option>)}</select></label>}
      {toggle('evening','저녁 알림')}{prefs.evening&&clock('eveningTime','시각','저녁 알림 시각')}
      {toggle('quiet','알리지 않는 시간')}{prefs.quiet&&<>{clock('quietFrom','시작 시각')}{clock('quietTo','끝 시각')}</>}
    </fieldset>
    <section aria-label="오늘 알림 계획"><h3>오늘 알림 계획 · 아직 보내지 않음</h3>
      {preview.length?preview.map(item=><button type="button" key={item.kind+(item.taskId??'')} onClick={()=>open(item)}>{item.time} · {item.text}</button>):<p>위 설정대로라면 오늘 알릴 것이 없어요.</p>}
    </section>
    {error&&<p role="alert">{error}</p>}
    <div className={styles.controls}><button type="submit" disabled={store.readOnly||busy}>저장</button>{!v4&&<button type="button" onClick={close}>닫기</button>}</div>
  </form></div>;
}
