import {useCallback,useEffect,useRef,useState} from 'react';
import {confirmedOwner,currentTicket,finishLocalErasure,readOwnerDeviceId,readTicket,rememberTicket,removeOwnerDb,tabTicketKey,ticketKey,
  type ErasureCall,type ErasureTicket} from '../../../../lib/flow/task-unit/store/account-erasure';

export type ErasurePhase='sending'|'checking'|'unknown'|'unconfirmed'|'expired'|'cleaning'|'cleanup-error'|'done';
type Status={ticket:ErasureTicket;phase:ErasurePhase;reason?:string};
export function useAccountErasure(enabled:boolean,owner:string|null|undefined,call:ErasureCall,freeze:(owner:string)=>void,signedOut:(owner:string)=>void){
  const [status,setStatus]=useState<Status|null>(null);
  const live=useRef({enabled,owner,call,freeze,signedOut});live.current={enabled,owner,call,freeze,signedOut};
  const active=useRef(new Map<string,AbortController>()),dismissed=useRef<string|null>(null);
  const verified=useRef(new Map<string,unknown>());
  const run=useCallback(async(ticket:ErasureTicket,mode:'delete'|'status')=>{
    if(!live.current.enabled||mode==='delete'&&live.current.owner!==ticket.owner||active.current.has(ticket.proof))return;
    const control=new AbortController();active.current.set(ticket.proof,control);
    let confirmed=false;
    const report=(phase:ErasurePhase,reason?:string)=>{if(!control.signal.aborted)setStatus({ticket,phase,reason});};
    try{
      report(mode==='delete'?'sending':'checking');
      const reply=verified.current.get(ticket.proof)??await live.current.call(mode==='delete'?
        {kind:'delete',proof:ticket.proof,confirmation:'지우기'}:{kind:'status',proof:ticket.proof},control.signal);
      if(control.signal.aborted)return;
      confirmed=await confirmedOwner(ticket,reply);
      if(!confirmed){report('unconfirmed');return;}
      verified.current.set(ticket.proof,reply);report('cleaning');live.current.freeze(ticket.owner);
      const local=window.localStorage,tab=window.sessionStorage;
      // A second event wakes tabs whose first status check preceded the server commit.
      const marker=JSON.stringify({...ticket,confirmed:true});
      if(local.getItem(ticketKey(ticket.owner))!==marker)local.setItem(ticketKey(ticket.owner),marker);
      await finishLocalErasure(ticket,reply,{close:live.current.freeze,readDeviceId:id=>readOwnerDeviceId(window.indexedDB,id),
        removeDb:id=>removeOwnerDb(window.indexedDB,id),local,tab});
      if(control.signal.aborted)return;
      // Keep only the lookup receipt for suspended tabs on this browser. It contains no account writing.
      if(readTicket(tab.getItem(tabTicketKey))?.proof===ticket.proof)tab.removeItem(tabTicketKey);
      live.current.signedOut(ticket.owner);report('done');
    }catch(e){
      if(control.signal.aborted)return;
      const reason=e instanceof Error?e.message:'unavailable';
      report(confirmed?'cleanup-error':reason==='expired'?'expired':mode==='delete'&&['changed','reauth-required','data-hold','approval-required','invalid'].includes(reason)?'unconfirmed':'unknown',reason);
    }finally{active.current.delete(ticket.proof);}
  },[]);
  useEffect(()=>{
    if(!enabled||owner===undefined)return;
    const check=(ticket:ErasureTicket|null)=>{
      if(!ticket||(owner!==null&&owner!==ticket.owner)||dismissed.current===ticket.proof)return;
      void run(ticket,'status');
    };
    try{
      const local=window.localStorage,tab=window.sessionStorage,saved=currentTicket(owner,local,tab);
      // A completed marker older than the status lookup window contains no recoverable writing.
      if(saved&&Date.now()>Date.parse(saved.expiresAt)+86400000&&local.getItem(ticketKey(saved.owner))?.includes('"confirmed":true')){
        local.removeItem(ticketKey(saved.owner));
      }else check(saved);
    }catch{/* Unavailable storage never proves the account or its device copy was removed. */}
    const changed=(event:StorageEvent)=>{
      if(!owner||event.key!==ticketKey(owner))return;
      const saved=readTicket(event.newValue);
      if(!saved||saved.owner!==owner)return;
      try{window.sessionStorage.setItem(tabTicketKey,JSON.stringify(saved));}catch{}
      if(event.newValue?.includes('"confirmed":true'))dismissed.current=null;
      check(saved);
    };
    window.addEventListener('storage',changed);return ()=>window.removeEventListener('storage',changed);
  },[enabled,owner,run]);
  useEffect(()=>()=>{for(const job of active.current.values())job.abort();},[]);
  const commit=useCallback((ticket:ErasureTicket,confirmation:string)=>{
    if(!live.current.enabled||live.current.owner!==ticket.owner||confirmation!=='지우기')throw Error('session-changed');
    rememberTicket(ticket,window.localStorage,window.sessionStorage);
    dismissed.current=null;verified.current.delete(ticket.proof);void run(ticket,'delete');
  },[run]);
  function dismiss(){if(status)dismissed.current=status.ticket.proof;setStatus(null);}
  return {commit,status:enabled&&owner!==undefined&&status&&(!owner||status.ticket.owner===owner)?status:null,
    check:(t:ErasureTicket)=>void run(t,'status'),dismiss};
}

