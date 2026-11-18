import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
const n='20261119164000_flowme_tu_account_erase_v1';
const read=(p:string)=>readFileSync(resolve('supabase',p),'utf8').replaceAll('\r','');
const up=read('migrations/'+n+'.sql'),down=read('rollback/'+n+'.sql'),dry=read('dryrun/'+n+'.dryrun.sql');
const approve=read('approval/step7-open-account-erasure.sql'),close=read('approval/step7-close-account-erasure.sql');
function cut(src:string,from:string,to:string){const a=src.indexOf(from),b=src.indexOf(to,a+from.length);assert.ok(a>=0&&b>a);return src.slice(a,b);}
test('stage7 default install omits auth deletion rights; opening and closing have distinct guarded scope and optional NO ACTION FK',()=>{
  assert.match(up,/as \$closed\$ select false/);assert.doesNotMatch(up,/delete from auth\.users|grant execute[^;]*to anon/i);
  assert.match(approve,/delete from auth\.users u where u\.id=actor/);assert.doesNotMatch(approve,/grant (delete|all) on|delete from storage\.objects/i);
  assert.match(close,/revoke execute on function public\.flowme_tu_account_delete_v1/);assert.match(close,/raise insufficient_privilege/);
  for(const [_,name] of up.matchAll(/create function ([\w.]+)\(/g))assert.ok(down.includes('drop function '+name+'('),name);
  const fk=read('approval/step7-add-auth-owner-fk.sql');assert.match(fk,/left join auth\.users[\s\S]*missing<>0[\s\S]*references auth\.users\(id\) on delete no action not valid/i);
  assert.match(fk,/validate constraint/);assert.match(read('approval/step7-remove-auth-owner-fk.sql'),/drop constraint if exists tu_accounts_auth_owner_stage7/);
});
test('stage7 checks actor, current session, age, choice, text, epoch and cursor after locking and before a single destructive transaction',()=>{
  const scope=cut(up,'as $scope$','end;$scope$'),erase=cut(up,'as $erase$','end;$erase$');
  assert.match(scope,/s\.id=sid and s\.user_id=actor/);assert.match(scope,/session_at<clock_timestamp\(\)-interval '10 minutes'/);
  assert.match(scope,/auth\.jwt\(\)->>'session_id'/);assert.match(erase,/c->>'confirmation' is distinct from '지우기'/);assert.match(erase,/\('skip','downloaded'\)/);
  const prepare=erase.indexOf('scope:=flowme_private.tu_account_scope_v1()'),hold=erase.indexOf('tu_account_clear_v1()'),
    firstWrite=erase.indexOf('update flowme_private.tu_folders_v1'),mutation=erase.indexOf('delete from flowme_private.tu_accounts_v1'),final=erase.indexOf('tu_account_auth_final_v1();');
  assert.ok(erase.indexOf('lock table')<prepare&&prepare<hold&&hold<firstWrite&&firstWrite<mutation&&mutation<final&&erase.indexOf('insert into flowme_private.tu_erasure_receipts_v1')>final);
  for(const k of ['epoch','cursor','legacyRevision','sourceFence'])assert.ok(erase.includes("s->'"+k+"' is distinct from c->'"+k+"'"));
  assert.match(erase,/between now_ms-300000 and now_ms\) is not true/);assert.match(dry,/missing issue time accepted/);assert.match(erase,/exception when foreign_key_violation or insufficient_privilege/);
  assert.match(erase,/tu_account_signature_v1\(actor::text,'delete'/);assert.match(up,/tu_account_signature_v1\('-','status'/);
});
test('stage7 prevents partial storage or shared-public deletion, preserves peers and exposes only digest/time for lost replies',()=>{
  assert.match(up,/storage\.objects o where o\.owner_id=actor::text/);assert.doesNotMatch(up+approve,/delete from storage\.objects/i);
  for(const item of ['flowme_snapshot_','pg_catalog.pg_constraint','alpha_social_media_v1','alpha_social_repository_shape_v1(projected)','alpha_preservation_archives_v1','auth.refresh_tokens r','auth.identities i','tu_account_redact_v1'])assert.ok(up.includes(item),item);
  assert.match(up,/tu_flow_imports_v1 i where i\.owner_id<>actor/);
  assert.match(up,/when j\.r#>>'\{flow_ref,flow,flowId\}'=any\(flow_ids\)/);
  assert.doesNotMatch(cut(up,'for peer in','delete from flowme_private.tu_accounts'),/(delete from|update) flowme_private\.tu_(tasks|day_records|occurrences|repeats)_v1/);
  const receipt=cut(up,'create table flowme_private.tu_erasure_receipts_v1(',');');assert.match(receipt,/receipt_digest/);assert.match(receipt,/completed_at/);
  assert.doesNotMatch(receipt,/owner|user|uuid|email|session|address|proof/);assert.match(up,/at_ms-30000/);
  assert.match(dry,/^begin;/m);assert.match(dry,/rollback;\s*$/);
  for(const check of ['stale fence lost data','deletion incomplete','recipient copy or source mismatch','lost reply cannot be confirmed'])assert.ok(dry.includes(check));
});
