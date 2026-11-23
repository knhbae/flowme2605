import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';

const n='20261123200000_flowme_tu_start_v1';
const read=(p:string)=>readFileSync(resolve('supabase',p),'utf8').replaceAll('\r','');
const up=read('migrations/'+n+'.sql'),down=read('rollback/'+n+'.sql');
const body=up.slice(up.indexOf('as $start$'),up.indexOf('$start$;'));

test('a new account starts only when it has nothing anywhere; everyone else is unchanged',()=>{
  assert.match(up,/create function flowme_private\.tu_start_v1\(\) returns jsonb\nlanguage plpgsql volatile security definer set search_path='' set row_security=off/);
  assert.match(body,/if actor is null or flowme_private\.live_session_v1\(\) is not true then return '\{"ok":false,"reason":"unauthenticated"\}'/);
  assert.match(body,/select u\.is_anonymous into anonymous from auth\.users u where u\.id=actor;\n\s*if anonymous is distinct from false then return/);
  assert.match(body,/if not exists\(select 1 from flowme_private\.tu_accounts_v1 a where a\.owner_id=actor\) then/);
  assert.match(body,/pg_advisory_xact_lock\(pg_catalog\.hashtextextended\('flowme-tu-start:'\|\|actor::text,0\)\)/);
  assert.match(body,/if exists\(select 1 from public\.flowme_alpha_accounts l where l\.owner_id=actor\) then return '\{"ok":false,"reason":"has-legacy"\}'/);
  assert.match(body,/values\(actor,'moved',pg_catalog\.pg_current_xact_id\(\)::text::integer,null,'\{"tu_start":"new-v1"\}'::jsonb\)\n\s*on conflict\(owner_id\) do nothing;/);
  assert.match(body,/return flowme_private\.tu_open_v1\(\);/);
  assert.doesNotMatch(body,/update |delete |flowme_alpha_accounts[^\n]*(insert|update)|ui_preview/,'writes one new row only; never touches old-screen rows or the preview flag');
  const enable=readFileSync(resolve('scripts/alpha/tu-enable-account.sql'),'utf8');
  assert.match(enable,/'moved', pg_catalog\.pg_current_xact_id\(\)::text::integer, null/,'same row shape as the operator enable script');
});

test('authenticated only on both; rollback drops both; PostgREST reloads',()=>{
  for(const fn of ['flowme_private.tu_start_v1()','public.flowme_tu_start_v1()']){
    assert.ok(up.includes('revoke all on function '+fn+' from public,anon,authenticated,service_role;'),fn);
    assert.ok(up.includes('grant execute on function '+fn+' to authenticated;'),fn);
  }
  assert.doesNotMatch(up.replace(/--[^\n]*/g,''),/\bto (anon|service_role|public)\b/);
  assert.match(up,/create function public\.flowme_tu_start_v1\(\) returns jsonb\nlanguage sql volatile security invoker set search_path=''/);
  assert.match(down,/drop function if exists public\.flowme_tu_start_v1\(\);\ndrop function if exists flowme_private\.tu_start_v1\(\);/);
  for(const sql of [up,down])assert.match(sql,/commit;\s*\n\s*notify pgrst, 'reload schema';\s*$/);
});
