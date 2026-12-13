import {useEffect,useState} from 'react';
import {onConsentBlock} from '../../../../lib/flow/task-unit/consent';

// Server refusals also retire sessions opened before CONSENT_GATE was enabled.
export function useConsent(owner:string|null|undefined,enabled:boolean|undefined) {
  const [accepted,setAccepted]=useState<string|null>(null);
  const [required,setRequired]=useState<string|null>(null);
  useEffect(()=>onConsentBlock(id=>{
    if(id!==owner)return;
    setAccepted(null);
    setRequired(id);
  }),[owner]);
  return {pending:!!owner&&(enabled||required===owner)&&accepted!==owner,setAccepted};
}
