'use client';
// G-02 (today2 r1): the move banner and its settings links stay on the /alpha first load; the move pages themselves
// (MigrationGate: preview, archive, commit) are in MigrationApp, which loads only on /alpha/migration (gate-lazy.tsx).
import { useEffect,useState } from 'react';
import { createPortal } from 'react-dom';
import type { MigrationInfo } from '../../../../lib/flow/task-unit/migration/session';
import { usePreview } from '../today/preview-context';
import { browserDeviceLines } from './device';
import { useReturnWindow } from './return-window';
import './migration.css';
import { migrationClient,returnDate,root,type MigrationClient,type MigrationSend } from './client';
import {OLD_SCREEN_CLOSED_NOTICE,takeOldScreenNotice,useOldScreenClosed} from '../old-screen';
export type Config={owner:string;transport:(signal:AbortSignal)=>MigrationSend};
export function useClient({owner,transport}:Config){
  const [client,setClient]=useState<MigrationClient|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    setClient(migrationClient(transport(controller.signal)));
    return ()=>controller.abort();
  },[owner,transport]);
  return client;
}
export function MigrationEntry({settings,onLink,...props}:Config&{settings:boolean;
  /** today-v4 D (11/23): the band becomes the top bar's "예전 화면의 글 N개 ›" link (gone once everything is checked). */
  onLink?:(link:{href:string;count:number}|null)=>void}){
  const client=useClient(props);
  const preview=usePreview();
  const [state,setState]=useState<{info:MigrationInfo;remaining:number;device:number;unread:boolean}|null>(null),[closed,setClosed]=useState(false);
  useEffect(()=>{
    if(!client)return;const controller=new AbortController();let active=true;
    void (async()=>{
      const info=await client.info();if(info.state!=='moved'||!info.id)return;
      let scan=await browserDeviceLines(props.owner,[],controller.signal),device=0,remaining=info.openReviews;
      if(scan.lines.length||remaining===undefined){
        const archive=await client.archive();if(archive.id!==info.id)return;
        scan=await browserDeviceLines(props.owner,archive.documents,controller.signal);
        const key=(r:{doc_id:string;line_index:number;raw:string})=>JSON.stringify([r.doc_id,r.line_index,r.raw]);
        const known=new Set(archive.reviews.filter(r=>r.source==='device').map(key));
        device=scan.lines.filter(l=>!known.has(key(l))).length;
        remaining=archive.reviews.filter(r=>r.state==='open').length;
      }
      let hidden=false;try{hidden=localStorage.getItem('flowme:tu:migration-banner:'+props.owner+':'+info.id)==='1';}catch{}
      if(active){setClosed(hidden);setState({info,remaining,device,unread:!scan.ok});}
    })().catch(()=>{/* The writing view stays available offline. Migration pages offer a retry. */});
    return ()=>{active=false;controller.abort();};
  },[client,props.owner]);
  const canReturn=useReturnWindow(state?.info??null);
  const linkCount=state?state.remaining+state.device:0;
  useEffect(()=>{if(!onLink || settings)return;onLink(state && (linkCount>0 || state.unread)?{href:root+'?view=reviews',count:linkCount}:null);},[onLink,settings,state,linkCount]);
  // 11/23: arriving from a closed old-screen address (/alpha?old=closed) shows one line here, once, above the banner.
  const oldClosed=useOldScreenClosed(),[oldNotice,setOldNotice]=useState(false);
  useEffect(()=>{if(!settings&&oldClosed&&takeOldScreenNotice())setOldNotice(true);},[settings,oldClosed]);
  const [slots,setSlots]=useState<{top:HTMLElement|null;bottom:HTMLElement|null}|null>(null);
  useEffect(()=>{setSlots(settings?{top:document.getElementById('tu-migration-settings'),bottom:document.getElementById('tu-migration-return')}:null);},[settings]);
  if(settings)return <>{state&&slots?.top&&createPortal(<div className="tuMigrationLinks"><a href={root+'?view=reviews'}>확인할 것</a>
    <a href={root+'?view=archive'}>예전 글 보기</a></div>,slots.top)}
    {state&&slots?.bottom&&canReturn&&createPortal(<div className="tuMigrationLinks"><a href={root+'?view=return'}>옛 화면으로 돌아가기 · {returnDate(state.info)}까지</a></div>,slots.bottom)}</>;
  const notice=oldNotice?<div className="tuMigrationBanner" role="status" data-old-screen-closed=""><span>{OLD_SCREEN_CLOSED_NOTICE}</span>
    <button type="button" aria-label="닫기" onClick={()=>setOldNotice(false)}>✕</button></div>:null;
  // D4 link mode: the band is the top bar's link; the one-time old-screen notice still shows here.
  if(onLink && !settings)return notice;
  if(!state||closed&&!state.device&&!state.unread)return notice;
  const close=()=>{try{localStorage.setItem('flowme:tu:migration-banner:'+props.owner+':'+state.info.id,'1');}catch{}setClosed(true);};
  // today-v4 (V10): one compact line; the lines left on this device stay in it until checked.
  if(preview)return <>{notice}<div className="tuMigrationBanner" aria-label="옮긴 글" data-v4-migration-banner=""><a href={root+'?view=reviews'}>예전 화면에서 옮겨 왔어요 · 확인할 것 {state.remaining}개
    {(state.device>0||state.unread)?' · '+(state.unread?'기기에 남은 글 확인':'이 기기에 남은 글 '+state.device+'줄'):''} ›</a>
    <button type="button" aria-label="닫기" onClick={close}>✕</button></div></>;
  const {counts,movedCount}=state.info;
  return <>{notice}<div className="tuMigrationBanner" aria-label="옮긴 글"><span>옮겨진 것 {movedCount??(counts?counts.tasks+counts.folders+counts.dayMemos:0)}개</span> · <a href={root+'?view=reviews'}>확인할 것 {state.remaining}개</a> · <a href={root+'?view=archive'}>예전 글 보기</a>
    {(state.device>0||state.unread)&&<a href={root+'?view=reviews'}>{state.unread?'기기에 남은 글 확인':'이 기기에 남은 글 '+state.device+'줄'}</a>}
    <button type="button" onClick={()=>{try{localStorage.setItem('flowme:tu:migration-banner:'+props.owner+':'+state.info.id,'1');}catch{}setClosed(true);}}>닫기</button></div></>;
}
