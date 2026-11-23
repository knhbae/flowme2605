import { useEffect, useState } from 'react';
import { notificationPlan,type NotificationPreferences,type NoticePreview,type NoticeRow } from '../../../../lib/flow/task-unit/compute/notification-plan';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import styles from './Settings.module.css';
import { usePreview } from '../today/preview-context';
import { MorningPush } from './MorningPush';
import type { PushCall } from './push-client';

type Props={store:TuStore;owner:string;day:string;rows:readonly NoticeRow[];overdue:number;close:()=>void;open:(item:NoticePreview)=>void;
  /** today-v4 preview (step 1, 11/23): the server-sent morning summary switch. */
  push?:PushCall};
export function NotificationSettings({store,owner,day,rows,overdue,close,open,push}:Props){
  const v4=usePreview();
  const [opened]=useState<NotificationPreferences>(()=>({...store.getSettings().notifications}));
  const [prefs,setPrefs]=useState(opened);
  const deviceKey='flowme:tu:notifications:'+owner+':'+store.deviceId;
  const [device,setDevice]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  useEffect(()=>{try{setDevice(localStorage.getItem(deviceKey)==='on');}catch{/* Device choice can remain off. */}},[deviceKey]);
  const preview=notificationPlan(day,rows,overdue,prefs);
  function change<K extends keyof NotificationPreferences>(key:K,value:NotificationPreferences[K]){setPrefs(old=>({...old,[key]:value}));}
  async function save(event:React.FormEvent){
    event.preventDefault();if(busy||store.readOnly)return;setBusy(true);setError('');
    try{
      const patch=Object.fromEntries((Object.keys(prefs) as (keyof NotificationPreferences)[])
        .filter(key=>prefs[key]!==opened[key]).map(key=>[key,prefs[key]]));
      if(Object.keys(patch).length)await store.updateSettings({notifications:patch});
      try{localStorage.setItem(deviceKey,device?'on':'off');}catch{setError('알림 시각을 저장했습니다. 이 기기에서 받을지 선택한 값은 저장하지 못했습니다.');return;}
      close();
    }catch{setError('알림 설정을 저장하지 못했습니다. 고른 값을 확인하고 다시 시도해 주세요.');}
    finally{setBusy(false);}
  }
  const toggle=(key:'morning'|'timed'|'evening'|'quiet',label:string)=><label><input type="checkbox" checked={prefs[key]} onChange={e=>change(key,e.target.checked)}/>{label}</label>;
  const clock=(key:'morningTime'|'eveningTime'|'quietFrom'|'quietTo',label:string,accessible=label)=><label>{label}<input type="time" aria-label={accessible} required value={prefs[key]} onChange={e=>change(key,e.target.value)}/></label>;
  const leadChoices=[5,10,30,60];
  return <div className={styles.overlay}><form role="dialog" aria-modal="true" aria-label="알림" className={styles.sheet} onSubmit={save}>
    <h2>알림</h2>
    {v4&&push&&<MorningPush call={push} readOnly={store.readOnly}/>}
    <label><input type="checkbox" disabled={store.readOnly||busy} checked={device} onChange={e=>setDevice(e.target.checked)}/>이 기기에서 알림 받기</label>
    <fieldset disabled={store.readOnly||busy}><legend>계정의 알림</legend>
      {toggle('morning','아침 요약')}{prefs.morning&&clock('morningTime','시각','아침 요약 시각')}
      {toggle('timed','시간이 정해진 할 일')}{prefs.timed&&<label>미리 알릴 시간<select value={prefs.leadMinutes} onChange={e=>change('leadMinutes',Number(e.target.value))}>
        {!leadChoices.includes(prefs.leadMinutes)&&<option disabled value={prefs.leadMinutes}>{prefs.leadMinutes?prefs.leadMinutes+'분 전':'시작할 때'}</option>}
        {leadChoices.map(m=><option key={m} value={m}>{m===60?'1시간 전':m+'분 전'}</option>)}</select></label>}
      {toggle('evening','저녁 알림')}{prefs.evening&&clock('eveningTime','시각','저녁 알림 시각')}
      {toggle('quiet','알리지 않는 시간')}{prefs.quiet&&<>{clock('quietFrom','시작 시각')}{clock('quietTo','끝 시각')}</>}
    </fieldset>
    <section aria-label="오늘 알림 미리 보기"><h3>오늘 알림 미리 보기</h3>
      {preview.length?preview.map(item=><button type="button" key={item.kind+(item.taskId??'')} onClick={()=>open(item)}>{item.time} · {item.text}</button>):<p>오늘 예정된 알림이 없습니다.</p>}
    </section>
    {error&&<p role="alert">{error}</p>}
    <div className={styles.controls}><button type="submit" disabled={store.readOnly||busy}>저장</button><button type="button" onClick={close}>닫기</button></div>
  </form></div>;
}
