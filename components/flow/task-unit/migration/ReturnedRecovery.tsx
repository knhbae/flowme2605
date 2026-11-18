'use client';
import { useEffect,useState } from 'react';
import { openTuDb } from '../../../../lib/flow/task-unit/store/idb';
import { readReturnedRecovery,type LocalText,type ReturnedRecovery as Recovery } from '../../../../lib/flow/task-unit/store/returned-recovery';
import { downloadText } from './client';

export function ReturnedRecovery({owner,liveText}:{owner:string;liveText?:()=>LocalText[]}){
  const [recovery,set]=useState<Recovery|null>(null),[attempt,retry]=useState(0),[message,say]=useState('');
  useEffect(()=>{
    let active=true;set(null);say('');
    let storage:Storage|null=null;try{storage=window.localStorage;}catch{}
    void readReturnedRecovery(owner,id=>openTuDb(id,window.indexedDB),storage,liveText?.())
      .then(result=>{if(active)set(result);});
    return ()=>{active=false;};
  },[owner,attempt,liveText]);
  const text=recovery?.entries.map(e=>e.text).join('\n\n')??'';
  async function copy(){
    try{await navigator.clipboard.writeText(text);say('복사했습니다.');}
    catch{say('위 글을 선택해 복사해 주세요.');}
  }
  return <section><h2>이 기기의 미전송 글</h2>
    {!recovery?<p role="status">기기에 남은 글을 읽고 있습니다.</p>:<>
      {recovery.incomplete&&<p role="alert">이 기기의 저장소를 모두 읽지 못했습니다. 읽을 수 있는 글부터 보관해 주세요.</p>}
      {!!recovery.entries.length&&<><p>다른 기기에서 옛 화면으로 돌아가기 전에 여기에 남은 글입니다.</p>
        <textarea aria-label="이 기기의 미전송 원문" readOnly value={text} onFocus={e=>e.currentTarget.select()}/>
        <button type="button" onClick={()=>void copy()}>미전송 글 복사</button>
        <button type="button" onClick={()=>{try{downloadText('FlowMe-이-기기의-미전송-글.txt',text);}catch{say('위 글을 선택해 복사해 주세요.');}}}>미전송 글 파일로 받기</button></>}
      {!recovery.incomplete&&!recovery.entries.length&&<p>이 기기에 미전송 글이 없습니다.</p>}
      {!!recovery.otherChanges&&<p>날짜 변경 등 글이 없는 미전송 작업 {recovery.otherChanges}개도 이 기기에 남아 있습니다.</p>}
      {message&&<p role="status">{message}</p>}
      <button type="button" onClick={()=>retry(n=>n+1)}>기기 글 다시 읽기</button></>}
  </section>;
}
