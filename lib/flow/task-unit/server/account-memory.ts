import {randomBytes,randomUUID} from 'node:crypto';
import {localMigrationMemory,type MemoryMigration} from './migration-memory';
import {confirmWindowMs,requireAccount,statusWindowMs,type Boundary} from './account-proof';

export class MemoryErasure{
  readonly key=randomBytes(32);
  private sessions=new Map<string,{id:string;at:number}>();
  private receipts=new Map<string,number>();
  constructor(readonly repository:MemoryMigration,private readonly now=Date.now,private readonly holds:ReadonlySet<string>=new Set()){}
  login(owner:string){
    requireAccount(!this.repository.backend.accountErased(owner),'unauthenticated');
    const session={id:randomUUID(),at:this.now()};this.sessions.set(owner,session);return session;
  }
  prepare(owner:string):Boundary{
    const db=this.repository.backend;
    requireAccount(!db.accountErased(owner),'unauthenticated');
    const clock=this.now(),session=this.sessions.get(owner)??this.login(owner),s=db.flowSnapshot(owner),legacy=this.repository.accountLegacy(owner);
    requireAccount(s.epoch>0||legacy.revision>=0,'unauthenticated');
    requireAccount(clock>=session.at&&clock-session.at<=10*60000,'reauth-required');
    requireAccount(!this.holds.has(owner)&&!legacy.held,'data-hold');
    return {owner,session:session.id,epoch:s.epoch,cursor:s.cursor,legacyRevision:legacy.revision,sourceFence:legacy.sourceFence,counts:{tasks:s.tasks.length,folders:s.folders.length,
      dayMemos:s.dayMemos.length,repeats:s.repeats.length,publishedFlows:legacy.count+s.heads.filter(h=>h.current_version_id&&!h.archived).length,legacyDocuments:legacy.documents}};
  }
  erase(owner:string,claim:Boundary&{issued:number},receipt:string){
    requireAccount(claim.owner===owner,'unauthenticated');
    const b=this.prepare(owner);
    requireAccount(b.session===claim.session,'reauth-required');
    requireAccount(this.now()-claim.issued<=confirmWindowMs,'expired');
    requireAccount(b.epoch===claim.epoch&&b.cursor===claim.cursor&&b.legacyRevision===claim.legacyRevision&&b.sourceFence===claim.sourceFence,'changed');
    this.repository.eraseFixtureAccount(owner,new Date(this.now()).toISOString());
    this.receipts.set(receipt,this.now());this.sessions.delete(owner);
  }
  confirmed(receipt:string){const at=this.receipts.get(receipt);return at!==undefined&&this.now()-at<=statusWindowMs;}
}
const cache=globalThis as typeof globalThis & {flowmeTuErasureMemory?:MemoryErasure};
export const localErasure=()=>cache.flowmeTuErasureMemory??=new MemoryErasure(localMigrationMemory());
