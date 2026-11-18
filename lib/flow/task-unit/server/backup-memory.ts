import { createHash } from 'node:crypto';
import { backupTableNames,type BackupDocument,type BackupTables } from './backup-format';
import { localMigrationMemory,type MemoryMigration } from './migration-memory';

// All reads below are synchronous. Another simulated operation cannot interleave a change between these tables.
export function memoryBackup(owner:string,repository:MemoryMigration=localMigrationMemory(),now=Date.now()):BackupDocument {
  const live=repository.backend.inspectBackup(owner),frames=repository.inspectBackup(owner);
  const account=live.account?{...live.account,...(frames.current??{migration_id:null,moved_at:null,return_until:null})}:null;
  const t=live.rows;
  const tables:BackupTables={
    tu_accounts_v1:account?[account]:[],tu_folders_v1:t.folders,tu_tasks_v1:t.tasks,tu_day_records_v1:t.dayRecords,
    tu_ops_v1:live.operations,tu_conflicts_v1:live.conflicts,tu_repeats_v1:t.repeats??[],tu_occurrences_v1:t.occurrences??[],tu_day_memos_v1:t.dayMemos??[],
    tu_migrations_v1:frames.migrations,tu_migration_ledger_v1:frames.ledger,tu_review_items_v1:frames.reviews,tu_flow_imports_v1:frames.imports,
  };
  // Old account snapshots can contain the account ID in identifiers, map keys and receipt payloads.
  const raw=JSON.stringify(tables);
  let ownerRef='~flowme-tu-owner~';
  while(raw.includes(ownerRef))ownerRef='~flowme-tu-owner~'+createHash('sha256').update(ownerRef).digest('hex');
  return {format:'flowme-tu-backup/1',schemaVersion:1,scope:'server-snapshot',exportedAt:new Date(now).toISOString(),ownerRef,
    state:live.head.state,epoch:live.head.epoch,cursor:live.head.seq,
    counts:Object.fromEntries(backupTableNames.map(k=>[k,tables[k].length])) as BackupDocument['counts'],
    tables:JSON.parse(raw.replaceAll(owner,ownerRef)) as BackupTables};
}
