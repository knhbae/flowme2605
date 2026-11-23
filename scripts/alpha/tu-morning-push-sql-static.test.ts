import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {PUSH_HOSTS} from '../../lib/flow/task-unit/server/push-handler';

const n='20261123090000_flowme_tu_morning_push_v1';
const read=(p:string)=>readFileSync(resolve('supabase',p),'utf8').replaceAll('\r','');
const up=read('migrations/'+n+'.sql'),down=read('rollback/'+n+'.sql'),dry=read('dryrun/'+n+'.dryrun.sql');
const erase=read('migrations/20261119164000_flowme_tu_account_erase_v1.sql');
const between=(src:string,from:string,to:string)=>{const a=src.indexOf(from),b=src.indexOf(to,a);assert.ok(a>=0&&b>a,from);return src.slice(a,b+to.length);};
const guard=(src:string)=>between(src,'function flowme_private.tu_account_clear_v1()','end;$clear$;');

test('account erasure: the guard accepts tu_push_v1 and nothing else changes; rollback restores it exactly (QA P1-2)',()=>{
  const original=guard(erase),mine=guard(up),restored=guard(down);
  assert.equal(mine.split(",'tu_push_v1'").length-1,2,'owner-table list and FK-child list');
  assert.equal(mine.replaceAll(",'tu_push_v1'",''),original);
  assert.equal(restored,original);
  assert.match(up,/owner_id uuid not null references flowme_private\.tu_accounts_v1\(owner_id\) on delete cascade/);
  // The delete path itself is untouched: only the guard is redefined.
  for(const name of ['tu_account_delete_v1','tu_account_prepare_v1','tu_account_scope_v1','tu_account_auth_final_v1'])assert.ok(!up.includes(name),name);
  assert.match(dry,/tu_account_clear_v1\(\) is not true/);assert.match(dry,/cascade did not remove/);assert.match(dry,/rollback;\s*$/);
});

test('every new function is dropped by the rollback, PostgREST reloads after both, the job is scheduled and removed',()=>{
  const created=[...up.matchAll(/create function ([\w.]+)\(/g)].map(m=>m[1]);
  assert.ok(created.length>=14);
  for(const name of created)assert.ok(down.includes('drop function if exists '+name+'('),name);
  assert.match(down,/drop table if exists flowme_private\.tu_push_v1;/);
  for(const sql of [up,down])assert.match(sql,/commit;\s*\n\s*notify pgrst, 'reload schema';\s*$/);
  assert.match(up,/cron\.schedule\('flowme-morning-push', '0 23 \* \* \*'/);assert.match(down,/cron\.unschedule\(jobid\) from cron\.job where jobname = 'flowme-morning-push'/);
  assert.doesNotMatch(up,/vault\.create_secret|decrypted_secret from vault\.decrypted_secrets where name = '[^']*' and/);
});

test('preview flag in the database, one owner per endpoint, owner-scoped cleanup, once a day (QA P1-3, P2)',()=>{
  for(const fn of ['tu_push_set_v1','tu_push_state_v1','tu_push_test_v1'])
    assert.match(between(up,'create function flowme_private.'+fn+'(','$;\nrevoke'),/tu_push_preview_internal_v1\(actor\)/,fn);
  assert.match(up,/a\.settings->>'ui_preview' = 'today-v4'/);
  const claim=between(up,'create function flowme_private.tu_morning_claim_v1(','$claim$;');
  assert.match(claim,/update flowme_private\.tu_push_v1 p set last_sent_on = today/);assert.match(claim,/p\.last_sent_on is distinct from today/);
  assert.match(claim,/tu_push_preview_internal_v1\(p\.owner_id\)/);
  assert.match(up,/endpoint text primary key/);assert.match(up,/on conflict \(endpoint\) do update set owner_id = excluded\.owner_id/);
  // QA 75d90d0b P2-3: saving the same endpoint again keeps today's sent mark; only a new owner clears it.
  assert.match(up,/last_sent_on = case when p\.owner_id = excluded\.owner_id then p\.last_sent_on end/);
  assert.doesNotMatch(up,/last_sent_on = null/);
  assert.match(dry,/same owner saving again sends twice/);
  assert.match(between(up,'create function flowme_private.tu_push_drop_v1(','$drop$;'),/p\.owner_id = x\.owner_id and p\.endpoint = x\.endpoint/);
  assert.match(up,/grant execute on function public\.flowme_tu_morning_claim_v1\(date\), public\.flowme_tu_push_drop_v1\(jsonb\) to service_role;/);
  assert.doesNotMatch(up,/flowme_tu_morning_claim_v1\(date\)[^;]*to authenticated|flowme_tu_push_drop_v1\(jsonb\)[^;]*to authenticated/);
});

test('the database accepts only the push services the app server and the Edge Function accept',()=>{
  const hosts=[...up.matchAll(/'\^https:\/\/\(([^)]+)\)\/'/g)].map(m=>m[1]);
  assert.equal(hosts.length,2,'table check and set function');
  const app=PUSH_HOSTS.source.replace(/^\^\(/,'').replace(/\)\$$/,'');
  for(const h of hosts)assert.equal(h,app);
});
