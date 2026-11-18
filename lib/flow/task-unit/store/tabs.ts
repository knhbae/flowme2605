import { newDeviceId } from '../model/ids';
import type { Snapshot, TuDatabase } from './idb';

export type TuTabs = {readonly readOnly:boolean; changed(ids:readonly string[]):void;
  assertWriter(s:Snapshot):void;
  lead(work:()=>Promise<void>):Promise<void>; close():void};
export type TabOptions = {locks?:LockManager; channel?:(name:string)=>BroadcastChannel; now?:()=>number};
export async function coordinate(owner:string,db:TuDatabase,onChange:(ids:string[])=>void,options:TabOptions):Promise<TuTabs> {
  const now=options.now ?? Date.now;
  const locks=options.locks;
  const channel=options.channel?.('flowme-tu-'+owner);
  const tab=newDeviceId(), lockName='flowme-tu-sync-'+owner;
  if (channel) channel.onmessage=(event:MessageEvent<unknown>)=>{
    if(Array.isArray(event.data) && event.data.every(x=>typeof x==='string')) onChange(event.data);
  };
  if(locks && channel) {
    let closed=false;
    return {readOnly:false,assertWriter(){},changed:ids=>channel.postMessage(ids),async lead(work) {
      await locks.request(lockName,{ifAvailable:true},async lock=>{if(lock && !closed)await work();});
    },close(){closed=true;channel.close();}};
  }
  // When cooperation is incomplete, arbitrate the single writer in an atomic IDB transaction.
  const ttl=45_000;
  let writable=false, closed=false;
  const claim = async()=>{
    await db.change('meta',s=>{
      const lease=s.meta.lease;
      writable=!lease || lease.tab===tab || lease.until<=now();
      if(writable) s.meta.lease={tab,until:now()+ttl};
    });
  };
  await claim();
  const timer=setInterval(()=>{ if(!closed && writable) void claim().catch(()=>{writable=false;}); },15_000);
  return {get readOnly(){return !writable;},assertWriter(s){
    if(closed || s.meta.lease?.tab!==tab){writable=false;throw new Error('read-only');}
    s.meta.lease={tab,until:now()+ttl};
  },changed:ids=>channel?.postMessage(ids),async lead(work) {
    if (!closed && writable) {await claim();if(writable)await work();}
  },close(){
    closed=true; clearInterval(timer); channel?.close();
    if(writable)void db.change('meta',s=>{if(s.meta.lease?.tab===tab)s.meta.lease=null;}).catch(()=>{});
  }};
}
