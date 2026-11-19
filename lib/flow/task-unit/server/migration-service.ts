import { isTuPullResult } from '../model/wire';
import { verifyMigration } from '../migration';
import { migrationRows } from '../migration/materialize';
import { previewSource, type MigrationRequest, type MigrationResponse, type MigrationSource, type VerifiedCommit } from '../migration/session';
export interface MigrationRepository {
  read(kind:'source'|'info'|'archive'|'changes'):Promise<MigrationResponse<unknown>>;
  commit(input:VerifiedCommit):Promise<MigrationResponse<unknown>>;
  action(input:Extract<MigrationRequest,{kind:'return'|'review'|'device'}>):Promise<MigrationResponse<unknown>>;
}
const fail=(reason:string)=>({ok:false as const,reason});
export async function runMigration(request:MigrationRequest,repo:MigrationRepository):Promise<MigrationResponse<unknown>> {
  if(request.kind==='commit'){
    const fresh=await repo.read('source');
    if(!fresh.ok)return fresh;
    const source=fresh.value as MigrationSource;
    if(source?.sourceToken!==request.sourceToken || source.revision!==request.expectedRevision)return fail('source-changed');
    const preview=previewSource(source,request.answers,request.deviceLines);
    if(preview.status!=='preview'||preview.plan.blockers.length)return fail('unsupported-source');
    if(preview.previewDigest!==request.previewDigest)return fail('preview-changed');
    const checks=verifyMigration(source.account,request.answers,preview.plan);
    if(Object.values(checks).some(x=>x!==true))return fail('migration-check');
    // Cursor and timestamps belong to the locked database transaction and are never accepted from the browser.
    const projection=migrationRows(preview.plan,0,'1970-01-01T00:00:00.000Z');
    if(!isTuPullResult({ok:true,value:{state:'moved',epoch:1,seq:projection.seq,next:projection.seq,done:true,purgeFloor:0,rows:projection.rows,conflicts:[]}}))return fail('unsupported-source');
    const rows=Object.fromEntries(Object.entries(projection.rows).map(([k,items])=>[k,
      items.map(({seq:_,created_at:__,updated_at:___,...values}:{seq:number;created_at?:string;updated_at?:string})=>values)]));
    return repo.commit({...request,rulesVersion:1,plan:preview.plan,checks,rows});
  }
  // Series review IDs can only be minted by the server's plan. A preserved rule has no editable TU destination.
  if(request.kind==='review' && request.reviewId.startsWith('mig-legacy-series-') && request.decision.kind!=='keep')return fail('invalid');
  if(request.kind==='return'||request.kind==='review'||request.kind==='device')return repo.action(request);
  return repo.read(request.kind);
}
