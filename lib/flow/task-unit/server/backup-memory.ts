import { createHash } from 'node:crypto';
import { rebindBackupOwner, type FlowBackupDocument,type BackupDocument,type BackupTables } from './backup-format';
import { localMigrationMemory,type MemoryMigration } from './migration-memory';

// All reads below are synchronous. Another simulated operation cannot interleave a change between these tables.
export function memoryBackup(owner:string,repository:MemoryMigration=localMigrationMemory(),now=Date.now()):BackupDocument {
  return snapshot(owner,repository,now,false) as BackupDocument;
}
export function memoryBackupV2(owner:string,repository:MemoryMigration=localMigrationMemory(),now=Date.now()):FlowBackupDocument {
  return snapshot(owner,repository,now,true) as FlowBackupDocument;
}
function snapshot(owner:string,repository:MemoryMigration,now:number,extended:boolean) {
  const live=repository.backend.inspectBackup(owner),frames=repository.inspectBackup(owner);
  const account=live.account?{...live.account,...(frames.current??{migration_id:null,moved_at:null,return_until:null})}:null;
  const t=live.rows;
  const tables:BackupTables={
    tu_accounts_v1:account?[account]:[],tu_folders_v1:t.folders,tu_tasks_v1:t.tasks,tu_day_records_v1:t.dayRecords,
    tu_ops_v1:live.operations,tu_conflicts_v1:live.conflicts,tu_repeats_v1:t.repeats??[],tu_occurrences_v1:t.occurrences??[],tu_day_memos_v1:t.dayMemos??[],
    tu_migrations_v1:frames.migrations,tu_migration_ledger_v1:frames.ledger,tu_review_items_v1:frames.reviews,tu_flow_imports_v1:frames.imports,
  };
  // Old account snapshots can contain the account ID in identifiers, map keys and receipt payloads.
  const flows=repository.backend.flowSnapshot(owner);
  const full={...tables,...(t.recordNotes?.length?{tu_record_notes_v1:t.recordNotes}:{}),...(t.timeBlocks?.length?{tu_time_blocks_v1:t.timeBlocks}:{}),...(t.anchorSeries?.length?{tu_anchor_series_v1:t.anchorSeries}:{}),tu_flow_imports_v1:[...tables.tu_flow_imports_v1,...flows.imports,...repository.backend.erasedImportRows(owner)],tu_flows_v1:flows.heads,tu_flow_versions_v1:flows.versions};
  const exported=extended?full:tables;
  const raw=JSON.stringify(exported);
  let ownerRef='~flowme-tu-owner~';
  while(raw.includes(ownerRef))ownerRef='~flowme-tu-owner~'+createHash('sha256').update(ownerRef).digest('hex');
  return {format:extended?'flowme-tu-backup/2':'flowme-tu-backup/1',schemaVersion:1,scope:'server-snapshot',exportedAt:new Date(now).toISOString(),ownerRef,
    state:live.head.state,epoch:live.head.epoch,cursor:live.head.seq,
    counts:Object.fromEntries(Object.entries(extended?full:tables).map(([k,rows])=>[k,rows.length])) as BackupDocument['counts'],
    tables:structuredClone(rebindBackupOwner(exported,owner,ownerRef)) as BackupTables};
}
