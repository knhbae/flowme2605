import type {MigrationInfo,MigrationRequest,MigrationSource} from '../../../../lib/flow/task-unit/migration/session';
import {MigrationRefusal,type MigrationClient} from './client';

export type CommitRequest=Extract<MigrationRequest,{kind:'commit'}>;
export type CommitAttempt={request:CommitRequest;total:number;epoch:number};
export type CommitOutcome='confirmed'|'refused'|'uncertain'|'changed';

// Only a rejection of this write can establish that the transaction did not run.
// A later read can fail even when the write has already committed.
const noWriteReasons=new Set(['invalid','origin-denied','unauthenticated','not-enabled','signing-config',
  'invalid-proof','source-changed','unsupported-source','preview-changed','migration-check','no-source']);

export async function attemptMigrationCommit(client:MigrationClient,attempt:CommitAttempt,previous:'initial'|'refused'|'uncertain',
  sameDeviceLines:(source:MigrationSource)=>Promise<boolean>):Promise<CommitOutcome>{
  const {request,epoch,total}=attempt;
  function outcome(info:MigrationInfo):CommitOutcome{
    if(info.state==='moved'&&info.id===request.id&&info.counts?.tasks===total)return 'confirmed';
    return info.state==='moved'||info.epoch!==epoch?'changed':'uncertain';
  }
  try{
    if(previous!=='initial'){
      const current=outcome(await client.info());
      if(current!=='uncertain')return current;
      const source=await client.source();
      if(source.sourceToken!==request.sourceToken||source.revision!==request.expectedRevision||!await sameDeviceLines(source))return 'changed';
    }
    try{await client.write(request);}
    catch(error){
      // A rejected retry cannot rule out the first request still finishing on the server.
      return previous!=='uncertain'&&error instanceof MigrationRefusal&&noWriteReasons.has(error.message)?'refused':'uncertain';
    }
    return outcome(await client.info());
  }catch{return 'uncertain';}
}
