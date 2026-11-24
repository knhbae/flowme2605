import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {allBackupColumns,backupColumns,backupTableNames} from '../../lib/flow/task-unit/server/backup-format';

const file='20261118152537_flowme_tu_backup_v1.sql';
const sql=(dir:string,f:string)=>readFileSync('supabase/'+dir+'/'+f,'utf8');
const up=sql('migrations',file),down=sql('rollback',file),dry=sql('dryrun',file.replace('.sql','.dryrun.sql'));
const previous=['20261118124746_flowme_tu_core_v1.sql','20261118135916_flowme_tu_stage3.sql','20261118144806_flowme_tu_migration_v1.sql']
  .map(f=>sql('migrations',f)).join('\n');

test('backup selects every current native TU column except the owning account, from exactly thirteen owner-scoped relations',()=>{
  const declared=[...previous.matchAll(/create table flowme_private\.(tu_\w+_v1)\s*\(([\s\S]*?)\n\);/g)];
  assert.deepEqual(declared.map(m=>m[1]).sort(),[...backupTableNames].sort());
  const physical=/(?<![a-z_])("[a-z_]+"|[a-z_]+)\s+(?:uuid|text|jsonb|boolean|bigint|int|integer|smallint|date|time|timestamptz)\b/gi;
  for(const [,table,body] of declared){
    const cols=[...body.matchAll(physical)].map(c=>c[1].replaceAll('"','')).filter(c=>c!=='owner_id');
    if(table==='tu_accounts_v1')cols.push('settings_seq','settings_at');
    const known=backupColumns[table as keyof typeof backupColumns].split(' ');
    assert.deepEqual(cols.sort(),[...known].sort(),table);
    const projection=new RegExp("from \\(\\s*select ((?:r\\.(?:\\w+|\"time\")\\s*,?\\s*)+)from flowme_private\\."+table+" r where r\\.owner_id=actor\\) row_data").exec(up);
    assert.ok(projection,table);
    assert.deepEqual([...projection[1].matchAll(/r\."?(\w+)"?/g)].map(m=>m[1]).sort(),known.sort());
  }
  assert.doesNotMatch(up,/\b(?:insert|update|delete|truncate|create\s+table|create\s+trigger)\b/i);
  assert.doesNotMatch(up,/alpha_command_signing_keys|auth\.users|auth\.sessions|social_state|public\.flowme_alpha_accounts/);
});
test('backup uses stable empty-argument reads, checks the live session, excludes pending device data and supports a non-destructive rollback',()=>{
  assert.equal([...up.matchAll(/returns jsonb language (?:sql|plpgsql) stable security \w+ set search_path=''/g)].length,3);
  assert.equal([...up.matchAll(/flowme_private\.live_session_v1\(\) is not true/g)].length,2);
  assert.equal([...up.matchAll(/^grant execute on function .* to authenticated;/gm)].length,2);
  assert.doesNotMatch(up,/grant execute on function flowme_private\.tu_backup_document_v1/);
  assert.match(up,/'scope','server-snapshot'/);
  assert.match(up,/replace\(wire,actor::text,owner_ref\)::jsonb/);
  assert.match(up,/jsonb_object_agg\(t\.name,jsonb_array_length\(t\.rows_value\)\)/);
  assert.match(up,/select jsonb_build_object\([\s\S]*?\) into table_rows;/);
  assert.equal([...down.matchAll(/^drop function /gm)].length,3);
  assert.doesNotMatch(down,/drop table|cascade/i);
  assert.match(dry,/owner_a uuid:=gen_random_uuid\(\);owner_b uuid:=gen_random_uuid\(\)/);
  assert.match(dry,/before_cursor/);assert.match(dry,/^rollback;\s*$/m);
  assert.doesNotMatch(dry,/\bcommit;|auth\.users|auth\.sessions|alpha_command_signing_keys/i);
  for(const name of backupTableNames)assert.ok(dry.includes('insert into flowme_private.'+name+'('));
});
test('operator restoration binds only the target owner and the complete fixed table manifest in dependency order',()=>{
  const restore=sql('operator','tu-backup-restore.sql');
  const raw=/manifest constant jsonb:='(\[[\s\S]*?\])';/.exec(restore);
  assert.ok(raw);
  const manifest=JSON.parse(raw[1]) as [string,string][];
  assert.equal(manifest.length,15);
  assert.deepEqual(Object.fromEntries(manifest),allBackupColumns);
  assert.deepEqual(manifest.slice(0,13).map(([name])=>name),backupTableNames);
  const names=manifest.map(([name])=>name);
  for(const [parent,child] of [['tu_accounts_v1','tu_folders_v1'],['tu_folders_v1','tu_tasks_v1'],['tu_tasks_v1','tu_day_records_v1'],
    ['tu_migrations_v1','tu_migration_ledger_v1'],['tu_migrations_v1','tu_review_items_v1'],['tu_flows_v1','tu_flow_versions_v1']])assert.ok(names.indexOf(parent)<names.indexOf(child));
  assert.match(restore,/pg_temp\.restore_tu_backup\(actor uuid,doc jsonb\) returns void[\s\S]*security invoker set search_path='' set row_security=off/);
  assert.match(restore,/auth\.uid\(\) is distinct from actor[\s\S]*u\.id=actor for key share/);
  assert.doesNotMatch(restore,/\b(?:grant|commit|truncate|delete from|update flowme_private|on conflict|security definer)\b/i);
  assert.match(restore,/restore-target-not-empty[\s\S]*target<>all\(table_names\)[\s\S]*insert into/);
  // 기록 종류 v3 (20261124140000): the nullable columns a table may or may not have are named once; a row carries them only
  // where the table has them, and a row that leaves them out restores them as null.
  assert.ok(restore.includes(`added constant jsonb:='{"tu_day_records_v1":["amount","started_at","done_kind"],"tu_occurrences_v1":["amount","started_at","done_kind"],"tu_repeats_v1":["goal"]}';`));
  assert.match(restore,/tu_keys_internal_v1\(item,fields,present_fields\)[\s\S]*unnest\(fields\|\|present_fields\)[\s\S]*jsonb_populate_recordset[\s\S]*replace\(rows_in::text,owner_ref,actor::text\)/);
  assert.match(restore,/when unique_violation then raise exception 'restore-identity-conflict'/);
});
test('operator round trip compares re-exported headers and rows, allowing v1 on v2 only when both Flow tables are empty',()=>{
  const restore=sql('operator','tu-backup-restore.sql');
  const checked=restore.slice(restore.indexOf('actual:=flowme_private.tu_backup_document_v1()'));
  assert.ok(checked.includes("actual#>'{tables,tu_flows_v1}' is distinct from '[]'::jsonb"));
  assert.ok(checked.includes("actual#>'{tables,tu_flow_versions_v1}' is distinct from '[]'::jsonb"));
  assert.ok(checked.includes("(actual-'exportedAt') is distinct from (doc-'exportedAt')"));
  assert.ok(checked.includes("raise exception 'restore-round-trip-mismatch'"));
});
