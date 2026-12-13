import {localTuBackend} from './memory-backend';
import {localMigrationMemory} from './migration-memory';
import {TERMS_VERSION,type ConsentRequest} from '../consent';

type RecordRow={accountId:string;ageOk:boolean;termsVersion:typeof TERMS_VERSION|null;recordedAt:string};
const cache=globalThis as typeof globalThis & {flowmeSyntheticConsent?: Map<string,RecordRow>};
export const syntheticConsent=cache.flowmeSyntheticConsent??=new Map<string,RecordRow>();

// Only after loopback, development, fixture bearer and memory backend checks.
// Inspect both repositories and mutate synchronously, including on a stale exit request.
export function memoryConsent(owner:string, request:ConsentRequest, deletionEnabled:boolean) {
  const legacy=localMigrationMemory().source.has(owner);
  const open=localTuBackend.handle(owner,{kind:'open'});
  if(!open.ok || !open.value || !('exists' in open.value)) return null;
  const exists=legacy || open.value.exists;
  const prior=syntheticConsent.get(owner);
  if(prior) return prior.ageOk?'accepted':'locked';
  if(request.kind==='status') return exists?'existing':'new';
  if(request.kind==='cancel-signup'){
    if(exists || !deletionEnabled)return null;
    localTuBackend.eraseFixtureAccount(owner,new Date().toISOString());
    return localTuBackend.accountErased(owner)?'deleted':null;
  }
  if(request.kind==='lock'&&!exists)return null;
  const ageOk=request.kind==='accept';
  syntheticConsent.set(owner,{accountId:owner,ageOk,termsVersion:ageOk?TERMS_VERSION:null,recordedAt:new Date().toISOString()});
  return ageOk?'accepted':'locked';
}
