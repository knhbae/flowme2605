import {ConsentBlocked,checkConsentResponse} from '../../../lib/flow/task-unit/consent';
import type {VerifiedAlphaSession} from '../../../lib/flow/integrated-poc/alpha-auth/account-access';

type Link={href:string;label:string};
type AccountNotice={owner:string;heading:string;links:Link[]}&(
  {state:'legacy';showWithEditor:true;archiveId?:never}|{state:'moved';archiveId:string|null;showWithEditor?:never}
);
type Entry=AccountNotice|'unauthenticated'|null;
export const accountEntryTimeoutMs=6000;

function accountNotice(raw:unknown,owner:string):AccountNotice{
  if(!raw||typeof raw!=='object'||!('owner' in raw)||raw.owner!==owner||
    !('heading' in raw)||typeof raw.heading!=='string'||!raw.heading.trim()||!('links' in raw)||!Array.isArray(raw.links))throw Error('invalid-entry');
  const fields=raw as Record<string,unknown>;
  const archiveId=fields.archiveId;
  let notice:AccountNotice;
  let paths:string[];
  const common={owner,heading:raw.heading,links:raw.links};
  if(fields.state==='legacy'&&fields.showWithEditor===true&&archiveId===undefined){
    notice={...common,state:'legacy',showWithEditor:true};
    paths=['/alpha/migration'];
  }else if(fields.state==='moved'&&fields.showWithEditor===undefined&&(archiveId===null||typeof archiveId==='string'&&archiveId.trim())){
    notice={...common,state:'moved',archiveId};
    paths=['/alpha',archiveId?'/alpha/migration?view=archive':'/alpha/original'];
  }else throw Error('invalid-entry');
  if(notice.links.length!==paths.length||!notice.links.every((link,i)=>link?.href===paths[i]&&typeof link.label==='string'&&link.label.trim()))throw Error('invalid-entry');
  return notice;
}

/** This optional notice has two bounded attempts. Only a confirmed 401 or migrated-account receipt gates writing. */
export async function readAccountEntry(identity:VerifiedAlphaSession,scope:AbortSignal,request:typeof fetch=fetch,timeoutMs=accountEntryTimeoutMs):Promise<Entry>{
  for(let attempt=0;attempt<2;attempt++){
    scope.throwIfAborted();
    const controller=new AbortController(),cancel=()=>controller.abort();
    scope.addEventListener('abort',cancel,{once:true});
    const timer=setTimeout(cancel,timeoutMs);
    try{
      const response=await request('/api/alpha/account',{headers:{Authorization:'Bearer '+identity.accessToken,
        'X-Flowme-Owner':identity.userId,'X-Flowme-Entry-Version':'2'},cache:'no-store',credentials:'same-origin',redirect:'error',signal:controller.signal});
      controller.signal.throwIfAborted();
      checkConsentResponse(identity.userId,response.status);
      if(response.status===401)return 'unauthenticated';
      if(response.status===204)return null;
      if(!response.ok)throw Error('unavailable');
      const data=await response.json(); // Keep the same deadline while the response body is arriving.
      controller.signal.throwIfAborted();
      return accountNotice(data,identity.userId);
    }catch(error){if(error instanceof ConsentBlocked)throw error;scope.throwIfAborted();}
    finally{clearTimeout(timer);scope.removeEventListener('abort',cancel);controller.abort();}
  }
  return null;
}
