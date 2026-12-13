import {localTuBackend} from './memory-backend';
import {localMigrationMemory} from './migration-memory';
import {TERMS_VERSION,type ConsentRequest} from '../consent';

type RecordRow={accountId:string;ageOk:boolean;termsVersion:typeof TERMS_VERSION|null;recordedAt:string};
const cache=globalThis as typeof globalThis & {flowmeSyntheticConsent?: Map<string,RecordRow>};
export const syntheticConsent=cache.flowmeSyntheticConsent??=new Map<string,RecordRow>();

// Only after loopback, development, fixture bearer and memory backend checks.
export function memoryConsent(owner:string, request:ConsentRequest) {
  const prior=syntheticConsent.get(owner);
  if(prior) return prior.ageOk?'accepted':'locked';
  const legacy=localMigrationMemory().source.has(owner);
  const open=localTuBackend.handle(owner,{kind:'open'});
  if(!open.ok || !open.value || !('exists' in open.value)) return null;
  const exists=legacy || open.value.exists;
  if(request.kind==='status') return exists?'existing':'new';
  const ageOk=request.kind==='accept';
  if(!ageOk && !exists)return 'new';
  syntheticConsent.set(owner,{accountId:owner,ageOk,termsVersion:ageOk?TERMS_VERSION:null,recordedAt:new Date().toISOString()});
  return ageOk?'accepted':'locked';
}
