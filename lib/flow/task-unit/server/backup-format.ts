// Physical row columns in the portable file. The restoring account supplies owner_id.
export const backupColumns = {
  tu_accounts_v1: 'state epoch seq purge_floor schema_version migration_id moved_at return_until settings created_at updated_at settings_seq settings_at',
  tu_folders_v1: 'id parent_id title color icon end_date pinned sort_key closed_on source ext groups seq created_at updated_at deleted_at delete_batch',
  tu_tasks_v1: 'id parent_id folder_id title memo status percent done_on do_unit do_date do_time due_date wait_since sort_key first_date postpone_count moved_by_hand notify_off repeat_from origin own_values ext groups seq created_at updated_at deleted_at delete_batch',
  tu_day_records_v1: 'task_id day percent moved_to moved_unit late_days memo do_time done_subtask_ids source ext at_ms device_id seq created_at updated_at deleted_at',
  tu_ops_v1: 'op_id cmd_id batch_id epoch seq device_id kind entity_id payload result effect client_at server_at',
  tu_conflicts_v1: 'id entity entity_id grp kept other ext seq created_at updated_at resolved_at resolution resolved_by',
  tu_repeats_v1: 'id folder_id title memo time checklist rule start_date ends stopped_on prev_repeat_id notify_off origin ext groups delete_batch seq created_at updated_at deleted_at',
  tu_occurrences_v1: 'repeat_id day status percent time title_snapshot done_on done_item_ids detached_task_id memo ext at_ms device_id seq created_at updated_at deleted_at',
  tu_day_memos_v1: 'id day folder_id body sort_key origin ext groups delete_batch seq created_at updated_at deleted_at',
  tu_migrations_v1: 'id status rules_version source_revision source_token request_hash preview_digest snapshot answers counts checks retained_repeat_days seq_at_commit discarded committed_at returned_at return_fence',
  tu_migration_ledger_v1: 'migration_id doc_id line_index line_id raw kind dest dest_id dest_field note',
  tu_review_items_v1: 'migration_id id source doc_id line_id line_index raw reason state resolution seq created_at resolved_at',
  tu_flow_imports_v1: 'id folder_id flow_ref anchor_date items paused_at push_choice seq created_at updated_at',
} as const;
export type BackupTable = keyof typeof backupColumns;
export const backupTableNames = Object.keys(backupColumns) as BackupTable[];
export type BackupTables = Record<BackupTable, Record<string,unknown>[]>;
export type BackupDocument = {
  format:'flowme-tu-backup/1'; schemaVersion:1; exportedAt:string;
  state:'legacy'|'moved'|'returned'; epoch:number; cursor:number; ownerRef:string; scope:'server-snapshot';
  counts:Record<BackupTable,number>; tables:BackupTables;
};
export const flowBackupColumns={
  tu_flows_v1:'id source_folder_id current_version_id archived derived_from seq created_at updated_at',
  tu_flow_versions_v1:'id flow_id number status title summary anchor steps source author_label ext seq created_at published_at',
} as const;
const noteTable='tu_record_notes_v1';
/** 시간 조각 (20261202110000): like the notes, present only when the account has a row. */
const blockTable='tu_time_blocks_v1';
/** 날짜 미정 일정 보관 (20261207130000, flowme_tu_backup_v2): present only when the account has a series. */
const seriesTable='tu_anchor_series_v1';
type OptionalTable=typeof noteTable|typeof blockTable|typeof seriesTable;
const optionalTables:readonly string[]=[noteTable,blockTable,seriesTable];
export const allBackupColumns={...backupColumns,...flowBackupColumns,
  [noteTable]:'target_type target_id day fields version seq at_ms device_id created_at updated_at deleted_at',
  [blockTable]:'id target_type target_id day start_min minutes seq at_ms device_id created_at updated_at deleted_at',
  [seriesTable]:'id folder_id anchor_task_id anchor_title start_unit start_offset end_count until_offset definition projection_id origin ext seq at_ms device_id created_at updated_at deleted_at delete_batch'};
type AllTable=keyof typeof allBackupColumns;
export const allBackupNames=Object.keys(allBackupColumns) as AllTable[];
export type FlowBackupDocument=Omit<BackupDocument,'format'|'tables'|'counts'> & {format:'flowme-tu-backup/2';
  tables:Record<Exclude<AllTable,OptionalTable>,Record<string,unknown>[]> & Partial<Record<OptionalTable,Record<string,unknown>[]>>;counts:Record<Exclude<AllTable,OptionalTable>,number> & Partial<Record<OptionalTable,number>>};
const columns=Object.fromEntries(allBackupNames.map(k=>[k,allBackupColumns[k].split(' ')])) as Record<AllTable,string[]>;
const primaryKeys:Record<AllTable,string[]>={
  tu_record_notes_v1:['target_type','target_id','day'],tu_time_blocks_v1:['id'],tu_anchor_series_v1:['id'],tu_flows_v1:['id'],tu_flow_versions_v1:['id'],
  tu_accounts_v1:[],tu_folders_v1:['id'],tu_tasks_v1:['id'],tu_day_records_v1:['task_id','day'],tu_ops_v1:['op_id'],
  tu_conflicts_v1:['id'],tu_repeats_v1:['id'],tu_occurrences_v1:['repeat_id','day'],tu_day_memos_v1:['id'],
  tu_migrations_v1:['id'],tu_migration_ledger_v1:['migration_id','doc_id','line_index'],tu_review_items_v1:['migration_id','id'],tu_flow_imports_v1:['id'],
};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,keys:readonly string[])=>Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
/** 기록 종류 v3 (20261124140000) + repeat extras (20261126160000): columns a row may or may not have — files made before the migration lack them. */
export const addedBackupColumns:Partial<Record<string,readonly string[]>>={tu_day_records_v1:['amount','started_at','done_kind'],
  tu_occurrences_v1:['amount','started_at','done_kind'],tu_repeats_v1:['goal','own_values']};
const rowColumns=(x:Record<string,unknown>,table:string,keys:readonly string[])=>{
  const added=addedBackupColumns[table]??[],known=new Set([...keys,...added]);
  return keys.every(k=>Object.hasOwn(x,k))&&Object.keys(x).every(k=>known.has(k));
};
const integer=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;

// Physical owner_id columns are supplied on insert. Nested account references are exact scalar fields.
export function rebindBackupOwner(value: unknown, source: string, destination: string): unknown {
  if (!value || typeof value !== 'object') return value;
  let changed = false;
  const entries = Object.entries(value).map(([key, child]) => {
    const bound = ['owner_id','ownerId','actorId'].includes(key) && child === source ? destination
      : ['fields','rec_values','own_values'].includes(key) ? child : rebindBackupOwner(child, source, destination);
    if (bound !== child) changed = true;
    return [key, bound] as const;
  });
  if (!changed) return value;
  return Array.isArray(value) ? entries.map(([, child]) => child) : Object.fromEntries(entries);
}

export function isBackupDocument(doc:unknown, owner?:string):doc is BackupDocument|FlowBackupDocument {
  const names=object(doc)&&doc.format==='flowme-tu-backup/2'
    ? allBackupNames.filter(k=>!optionalTables.includes(k) || object(doc.tables) && Object.hasOwn(doc.tables,k)) : backupTableNames;
  if(!object(doc)||!exact(doc,['format','schemaVersion','exportedAt','state','epoch','cursor','ownerRef','scope','counts','tables'])
    || (doc.format!=='flowme-tu-backup/1'&&doc.format!=='flowme-tu-backup/2')||doc.schemaVersion!==1||doc.scope!=='server-snapshot'
    || typeof doc.exportedAt!=='string'||!Number.isFinite(Date.parse(doc.exportedAt))
    || !(doc.state==='legacy'||doc.state==='moved'||doc.state==='returned')||!integer(doc.epoch)||!integer(doc.cursor)
    || typeof doc.ownerRef!=='string'||!/^~flowme-tu-owner~(?:[0-9a-f]{64})?$/.test(doc.ownerRef)
    || !object(doc.counts)||!exact(doc.counts,names)||!object(doc.tables)||!exact(doc.tables,names))return false;
  for(const table of names){
    const rows=doc.tables[table];
    if(!Array.isArray(rows)||doc.counts[table]!==rows.length)return false;
    const seen=new Set<string>();
    for(const row of rows){
      if(!object(row)||!rowColumns(row,table,columns[table]))return false;
      if(Object.hasOwn(row,'seq')&&(!integer(row.seq)||row.seq>doc.cursor))return false;
      const key=primaryKeys[table].map(k=>row[k]);
      if(key.some((v,i)=>primaryKeys[table][i]==='line_index'?!integer(v):typeof v!=='string'||!v.length))return false;
      const token=JSON.stringify(key);
      if(seen.has(token))return false;
      seen.add(token);
    }
  }
  const accounts=doc.tables.tu_accounts_v1 as Record<string,unknown>[];
  if(accounts.length===0){
    if(doc.state!=='legacy'||doc.epoch!==0||doc.cursor!==0||Object.values(doc.counts).some(n=>n!==0))return false;
  }else if(accounts.length!==1||accounts[0].epoch!==doc.epoch||accounts[0].seq!==doc.cursor||accounts[0].state!==doc.state
    ||accounts[0].schema_version!==doc.schemaVersion||doc.epoch<1)return false;
  return owner===undefined||rebindBackupOwner(doc.tables,owner,doc.ownerRef)===doc.tables;
}
