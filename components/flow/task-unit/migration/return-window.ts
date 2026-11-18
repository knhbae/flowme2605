import { useEffect,useState } from 'react';
import type { MigrationInfo } from '../../../../lib/flow/task-unit/migration/session';

export function useReturnWindow(info:MigrationInfo|null){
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
  return !!(info?.canReturn&&info.returnUntil&&Date.parse(info.returnUntil)>now);
}
