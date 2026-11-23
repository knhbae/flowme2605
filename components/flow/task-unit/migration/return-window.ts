import { useEffect,useState } from 'react';
import type { MigrationInfo } from '../../../../lib/flow/task-unit/migration/session';
import { useOldScreenClosed } from '../old-screen';

export function useReturnWindow(info:MigrationInfo|null){
  // 11/23: with the old screen closed there is nowhere to return to; every "옛 화면으로 돌아가기" entry reads this.
  const oldClosed=useOldScreenClosed();
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    if(!info?.canReturn||!info.returnUntil)return;
    const deadline=Date.parse(info.returnUntil),remaining=deadline-Date.now();
    setNow(Date.now());
    if(remaining<=0)return;
    const timer=setTimeout(()=>setNow(Date.now()),Math.min(remaining+1,2_147_483_647));
    const refresh=()=>setNow(Date.now());window.addEventListener('pageshow',refresh);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{clearTimeout(timer);window.removeEventListener('pageshow',refresh);document.removeEventListener('visibilitychange',refresh);};
  },[info]);
  return !oldClosed&&!!(info?.canReturn&&info.returnUntil&&Date.parse(info.returnUntil)>now);
}
