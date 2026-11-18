import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {backupColumns,backupTableNames} from '../../lib/flow/task-unit/server/backup-format';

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
