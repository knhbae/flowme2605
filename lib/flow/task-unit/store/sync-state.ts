import type {TuOpenValue} from '../model/wire';
import type {Snapshot} from './idb';
import {putValue} from './memory-store';
import {keepPending} from './outbox';

export function resetGeneration(s:Snapshot,epoch:number,reason:string,now:number) {
  keepPending(s,reason,now,true);
  for(const [id,h] of s.held) if(!h.previousEpoch)s.held.set(id,{...h,previousEpoch:true});
  s.rows.clear();s.meta.cursor=0;s.meta.epoch=epoch;s.meta.generation++;s.meta.purgeFloor=0;s.meta.folderRedirects={};s.meta.undo=[];s.meta.stop=null;
}
export function isSendStop(reason:string|null):reason is 'invalid'|'origin-denied'|'signing-config'|'refused' {
  return reason==='invalid' || reason==='origin-denied' || reason==='signing-config' || reason==='refused';
}
export function acceptOpen(s:Snapshot,opened:TuOpenValue,now:number,resume=false) {
  if(opened.exists && opened.state==='returned'){
    // Another device returned this account. Its old batch and journal still belong to this device.
    s.meta.state='returned';s.meta.stop='not-enabled';return;
  }
  if ((s.meta.state==='returned' && opened.state==='moved') || (s.meta.epoch && s.meta.epoch !== opened.epoch)) {
    resetGeneration(s,opened.epoch,'epoch-mismatch',now);
  }
  s.meta.purgeFloor=opened.purgeFloor;
  if (opened.exists && opened.state === 'moved') {
    if((Object.hasOwn(opened.settings,'displayName') || Object.hasOwn(opened.settings,'notifications')) && !s.rows.has('preferences:account'))
      putValue(s,'preferences','account',{id:'account',settings:opened.settings,seq:0,updated_at:new Date(now).toISOString()},false);
    // Older candidates put authentication failures in held. Reuse the
    // original operation IDs even if the previous response was lost.
    for (const [id,h] of s.held) {
      if (h.reason !== 'unauthenticated' || h.previousEpoch) continue;
      s.outbox.set(h.key,{key:h.key,cmdId:h.cmdId,ops:h.ops,createdAt:h.heldAt,trackReceipt:h.trackReceipt,undoContext:h.undoContext});
      s.held.delete(id);
    }
    if(!isSendStop(s.meta.stop)||resume)s.meta.stop=null;
  } else if (s.outbox.size) {
    keepPending(s,'not-enabled',now,true);
    s.meta.stop='not-enabled';
  }
  s.meta.epoch=opened.epoch;
  s.meta.state=opened.exists ? opened.state : 'legacy';
}
