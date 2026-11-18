import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {migrations,output,rehearsal} from './tu-all-rehearsal';

const script=readFileSync(output,'utf8');
const fixture=script.slice(script.indexOf('-- End '+migrations.at(-1)));
const setup=script.slice(0,script.indexOf('-- Install '));

test('combined rehearsal reproduces all ten canonical installation bodies byte-for-byte in the requested order',()=>{
  assert.equal(script,rehearsal(),'Regenerate the all-rehearsal file after changing an input.');
  let end=0;
  for(const name of migrations){
    const original=readFileSync('supabase/migrations/'+name+'.sql','utf8').replace(/\r\n/g,'\n');
    let expected=original.replace(/^begin;\r?\n/im,'').replace(/^commit;[ \t]*\r?\n?$/im,'');
    if(name.includes('legacy_guard')){
      const ddl=expected.match(/^create trigger flowme_tu_legacy_guard_v1 [^\n]+\n[^\n]+;/m)![0];
      assert.equal(script.split(ddl).length,2);
      assert(script.indexOf(ddl)>script.indexOf("set local lock_timeout='500ms';"));
      expected=expected.replace(ddl+'\n','');
    }
    const marker='-- Install '+name+'\n',offset=script.indexOf(marker,end);
    assert(offset>=end,name);
    const actual=script.slice(offset+marker.length,script.indexOf('\n-- End '+name,offset));
    assert.equal(actual,expected,name);end=offset+marker.length+actual.length;
  }
  const restore=readFileSync('supabase/operator/tu-backup-restore.sql','utf8').replace(/\r\n/g,'\n');
  assert(fixture.includes(restore));
});
test('Windows checkout preserves the LF bytes of the handoff and each embedded source',()=>{
  const paths=[output,'supabase/operator/tu-backup-restore.sql','supabase/dryrun/tu-rehearsal-fixtures.sql.inc',
    'supabase/dryrun/tu-rehearsal-setup.sql.inc','supabase/dryrun/tu-rehearsal-run.sql.inc',
    ...migrations.map(name=>'supabase/migrations/'+name+'.sql')];
  const attrs=execFileSync('git',['check-attr','-z','eol','--',...paths],{encoding:'utf8'}).split('\0');
  assert.deepEqual(attrs,[...paths.flatMap(path=>[path,'eol','lf']),'']);
  for(const path of paths){
    const canonical=readFileSync(path,'utf8').replace(/\r\n/g,'\n');
    assert(!canonical.includes('\r'),path);
    const normalized=execFileSync('git',['-c','core.autocrlf=true','-c','core.safecrlf=false','hash-object','--path='+path,'--stdin'],
      {input:canonical.replace(/\n/g,'\r\n'),encoding:'utf8'});
    const expected=execFileSync('git',['hash-object','--no-filters','--stdin'],{input:canonical,encoding:'utf8'});
    assert.equal(normalized,expected,path);
  }
  assert(!script.includes('\r'),'The generated handoff itself must already use LF.');
});

test('empty and provisioned signing tables follow the same isolated path; restricted installs keep unsigned checks',()=>{
  assert.match(fixture,/alter table flowme_private\.alpha_command_signing_keys_v1 rename to tu_rehearsal_original_key;[\s\S]*create table flowme_private\.alpha_command_signing_keys_v1[\s\S]*insert into flowme_private\.alpha_command_signing_keys_v1 select true,m\.synthetic_key/);
  assert.match(fixture,/alter table flowme_private\.alpha_social_state_v1 rename to tu_rehearsal_original_social;[\s\S]*create table flowme_private\.alpha_social_state_v1/);
  assert.doesNotMatch(setup+fixture,/(?:from|update|delete from)\s+flowme_private\.(?:tu_rehearsal_original_key|alpha_command_signing_keys_v1)\b/i);
  assert.doesNotMatch(setup+fixture,/returning\s+(?:\*|secret_key)|empty signing table required|into\s+\w+\s+from\s+flowme_private\.alpha_command_signing_keys_v1/i);
  assert.match(fixture,/exception when insufficient_privilege or lock_not_available then[\s\S]*set skip_reason=sqlstate;/);
  assert.match(fixture,/not \(select active from pg_temp.tu_fixture_signing\) then\s+return pg_temp.unsigned_migration_write/);
  assert.match(fixture,/not \(select active from pg_temp.tu_fixture_signing\) then\s+perform pg_temp.check_unsigned_editions\(owner_a\);/);
  assert.match(fixture,/public.flowme_tu_flow_public_v1\(f,v\) is not null/);
  assert.match(fixture,/public.flowme_tu_flow_public_v1\(f,first_id\) is not null/);
});
test('rollback restores baseline and cannot hide a failed fixture; backup uses authenticated download, deletion, restore and comparison',()=>{
  assert.match(script,/^BEGIN;\nset local lock_timeout='2s';\nset local statement_timeout='30s';\nset local idle_in_transaction_session_timeout='5s';/);
  assert.doesNotMatch(script,/^\s*(?:commit\s*;|\\)/im);
  assert.match(fixture,/pg_temp\.check_legacy_guard\(actor\)[\s\S]*device memo changed a task or the review[\s\S]*pg_temp\.check_backup_restore\(actor\)[\s\S]*return did not preserve the original/);
  assert.match(fixture,/before_doc:=public\.flowme_tu_backup_v1\(\)[\s\S]*delete from flowme_private\.tu_accounts_v1 a where a.owner_id=actor;[\s\S]*pg_temp\.restore_tu_backup\(actor,before_doc->'value'\)[\s\S]*after_doc:=public\.flowme_tu_backup_v1\(\)/);
  assert.match(fixture,/after_doc#>'\{value,tables\}' is distinct from before_doc#>'\{value,tables\}'/);
  assert.match(fixture,/after_doc#>'\{value,counts\}' is distinct from before_doc#>'\{value,counts\}'/);
  assert.match(fixture,/set constraints all immediate;[\s\S]*incomplete or inconsistent fixture results[\s\S]*setval\('pg_temp.tu_rehearsal_complete'[\s\S]*rollback to savepoint before_install;[\s\S]*into strict route_code from pg_temp.tu_rehearsal_complete where is_called/);
  assert.match(fixture,/after_savepoint.fingerprint is distinct from original.fingerprint[\s\S]*count\(\*\) from public.flowme_alpha_accounts[\s\S]*is distinct from original.social_oid/);
});
test('late lock section contains just one DO statement and its releasing rollback-to',()=>{
  const hot=script.slice(script.indexOf("set local lock_timeout='500ms';"));
  assert(script.indexOf("set local lock_timeout='500ms';")>script.indexOf('create function pg_temp.run_flow_fixture()'));
  assert.match(hot,/^set local lock_timeout='500ms';\ndo \$run_cases\$[\s\S]*?alter table flowme_private.alpha_command_signing_keys_v1[\s\S]*?alter table flowme_private.alpha_social_state_v1[\s\S]*?create trigger flowme_tu_legacy_guard_v1[\s\S]*?perform pg_temp.run_migration_fixture\(\);\s+perform pg_temp.run_flow_fixture\(\);[\s\S]*?\n\$run_cases\$;\nrollback to savepoint before_install;/);
  assert.equal(hot.split('$run_cases$').length,3);
});
test('results require the actual route-specific markers and travel through the completed outer rollback',()=>{
  const expected=[...setup.matchAll(/\('([a-z_0-9]+)','(?:all|signed|unsigned)'\)/g)].map(hit=>hit[1]);
  assert.equal(expected.length,15);
  for(const path of expected)assert(fixture.includes("'"+path+"'"),path);
  assert.match(fixture,/pg_temp.tu_rehearsal_expected r left join pg_temp.tu_fixture_checks c using\(path\)[\s\S]*is distinct from \(c.path is not null\)/);
  assert.match(fixture,/signed_ran[\s\S]*post_run_check','new_session_required'[\s\S]*prepare flowme_tu_rehearsal_delivery_v2 as select pg_catalog.set_config[\s\S]*\nROLLBACK;[\s\S]*execute flowme_tu_rehearsal_delivery_v2;\ndeallocate flowme_tu_rehearsal_delivery_v2;\nselect pg_catalog.current_setting\('flowme.tu_rehearsal_delivery_v2'\)::jsonb as rehearsal_result;\s*$/);
});
