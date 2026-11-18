import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const sql=readFileSync('supabase/dryrun/tu-all-rehearsal.precheck.sql','utf8').replace(/^\s*--.*$/gm,'');
const code=sql.replace(/'(?:''|[^'])*'/g,"''");

test('precheck returns one catalog result inside a read-only transaction and reads no business tables',()=>{
  const statements=code.split(';').map(part=>part.trim()).filter(Boolean);
  assert.equal(statements.length,3);
  assert.equal(statements[0].toLowerCase(),'begin read only');
  assert.match(statements[1],/^with\b[\s\S]+as rehearsal_precheck\s+from roles$/i);
  assert.equal(statements[2].toLowerCase(),'rollback');
  assert.doesNotMatch(code,/\b(?:insert|update|delete|create|alter|drop|execute|copy|commit|notify|set_config)\b/i);
  assert.doesNotMatch(code,/\b(?:public|auth|flowme_private)\./i);
  const relations=[...code.matchAll(/\b(?:from|join)\s+([a-z_]+)\./gi)].map(hit=>hit[1]);
  assert.deepEqual([...new Set(relations)],['pg_catalog']);
  assert.doesNotMatch(code,/\b(?:query|client_addr|query_id|secret_key|tgargs|pg_get_triggerdef)\b/i);
});

test('precheck distinguishes direct ownership, effective privileges, SET ROLE and fixture-column inserts',()=>{
  assert.match(sql,/alpha_command_signing_keys_v1/);assert.match(sql,/alpha_social_state_v1/);
  assert.match(sql,/relowner=current_user::regrole::oid as direct_owner/);
  assert.match(sql,/pg_has_role\(current_user,relowner,'USAGE'\) as effective_owner/);
  assert.match(sql,/rolsuper or rolbypassrls/);
  assert.match(sql,/pg_has_role\(current_user, a\.oid, 'MEMBER'\)/);
  assert.match(sql,/pg_has_role\(session_user, a\.oid,[\s\S]*?160000 then 'SET' else 'MEMBER'/);
  assert.match(sql,/array\['id'\] else array\['id','user_id'\]/);
  assert.match(sql,/has_column_privilege\(t\.table_oid,a\.attnum,'INSERT'\)/);
  assert.match(sql,/MISSING_TABLE/);assert.match(sql,/MISSING_REQUIRED_PRIVILEGE/);
});

test('precheck lists both trigger sets and keeps old, queued and unobservable locks distinct',()=>{
  assert.match(sql,/t\.qualified_name in \('auth\.users','public\.flowme_alpha_accounts'\)/);
  assert.match(sql,/g\.tgisinternal as internal/);assert.match(sql,/g\.tgenabled as enabled_mode/);
  assert.match(sql,/l\.database=\(select d\.oid from pg_catalog\.pg_database d where d\.datname=current_database\(\)\)/);
  assert.match(sql,/l\.pid is distinct from pg_backend_pid\(\)/);
  assert.match(sql,/left join pg_catalog\.pg_stat_activity a on a\.pid=l\.pid/);
  assert.match(sql,/l\.granted and a\.xact_start <= statement_timestamp\(\)-interval '30 seconds'/);
  assert.match(sql,/l\.granted and a\.xact_start is null/);
  assert.match(sql,/where not l\.granted/);assert.match(sql,/LOCK_AGE_UNKNOWN/);
});
