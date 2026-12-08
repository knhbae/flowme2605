import { useRef, useState } from 'react';
import { notificationPlan,type NotificationPreferences,type NoticePreview,type NoticeRow } from '../../../../lib/flow/task-unit/compute/notification-plan';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import styles from './Settings.module.css';
import { usePreview } from '../today/preview-context';
import { SheetHead, useSheetClose } from '../today/SheetShell';
import { AlarmSettings } from './AlarmSettings';
import type { PushCall } from './push-client';

// 12/1 감사 6절 1·2·14: what this sheet sets is only what is really sent. Other accounts see the account's times as
// 준비 중 (nothing is sent to them) and a preview plan of what they would get.
// 시각 알림 1단계 (12/7): in the preview (with the push call) the sheet is AlarmSettings — this device's switch, 아침 요약,
// 시각 있는 할 일, 알리지 않는 시간 (each saved at once, so there is no 저장), 저녁 준비 중, the test and the privacy line.
export const NOTIFY_NOT_SENT='아래 설정은 저장해 두지만 아직 알림을 보내지 않아요.';
export const NOTIFY_DEVICE_LATER='이 기기로 알림을 보내는 기능은 아직 준비 중이에요.';
type Props={store:TuStore;owner:string;day:string;rows:readonly NoticeRow[];overdue:number;close:()=>void;open:(item:NoticePreview)=>void;
  /** today-v4 preview: the server-sent pushes (this device's switch and the test). */
  push?:PushCall};
export function NotificationSettings({store,owner,day,rows,overdue,close,open,push}:Props){
  const v4=usePreview();
  // Parts rules v1.3 (2-1): the shared head, scrim and swipe down in the preview (TuToday closes this sheet on Esc).
  const box=useRef<HTMLFormElement>(null);
  useSheetClose(close,box,{escape:false});
  const [opened]=useState<NotificationPreferences>(()=>({...store.getSettings().notifications}));
  // r6 원칙 2 (Codex r5 2): the account version this form opened on; 저장 sends it with what changed here.
  const [openedBase]=useState(()=>store.settingsBase?.()??0);
  const [prefs,setPrefs]=useState(opened);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const pushHere=!!(v4&&push);
  // B 1단계: time blocks today get their timed notices in the plan too (app plan only).
  const preview=notificationPlan(day,rows,overdue,prefs,store.getTimeBlocks?.()??[]);
  function change<K extends keyof NotificationPreferences>(key:K,value:NotificationPreferences[K]){setPrefs(old=>({...old,[key]:value}));}
  async function save(event:React.FormEvent){
    event.preventDefault();if(pushHere||busy||store.readOnly)return;setBusy(true);setError('');
    try{
      const patch=Object.fromEntries((Object.keys(prefs) as (keyof NotificationPreferences)[])
        .filter(key=>prefs[key]!==opened[key]).map(key=>[key,prefs[key]]));
      if(Object.keys(patch).length)await store.updateSettings({notifications:patch},openedBase);
      close();
    }catch{setError('알림 설정을 저장하지 못했습니다. 고른 값을 확인하고 다시 시도해 주세요.');}
    finally{setBusy(false);}
  }
  const toggle=(key:'morning'|'timed'|'evening'|'quiet',label:string)=><label><input type="checkbox" checked={prefs[key]} onChange={e=>change(key,e.target.checked)}/>{label}</label>;
  const clock=(key:'morningTime'|'eveningTime'|'quietFrom'|'quietTo',label:string,accessible=label)=><label>{label}<input type="time" aria-label={accessible} required value={prefs[key]} onChange={e=>change(key,e.target.value)}/></label>;
  const leadChoices=[5,10,30,60];
  return <div className={styles.overlay} data-v4-scrim={v4?'':undefined} onClick={v4?close:undefined}><form ref={box} role="dialog" aria-modal="true" aria-label="알림" data-v4-text-scale="" className={styles.sheet} data-v4-sheet={v4?'form':undefined} onClick={e=>e.stopPropagation()} onSubmit={save}>
    {v4?<SheetHead title="알림" close={close}/>:<h2>알림</h2>}
    {pushHere&&push?<AlarmSettings store={store} owner={owner} call={push}/>:<>
      <p data-tu-notify-device="">{NOTIFY_DEVICE_LATER}</p>
      <fieldset disabled={store.readOnly||busy} data-tu-notify-later=""><legend>앞으로 보낼 알림 · 준비 중</legend>
        <p>{NOTIFY_NOT_SENT}</p>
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
    </>}
    <div className={styles.controls}>{!pushHere&&<button type="submit" disabled={store.readOnly||busy}>저장</button>}{!v4&&<button type="button" onClick={close}>닫기</button>}</div>
  </form></div>;
}
