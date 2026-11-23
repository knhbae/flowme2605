import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';

const n='20261123190000_flowme_tu_public_import_v1';
const read=(p:string)=>readFileSync(resolve('supabase',p),'utf8').replaceAll('\r','');
const up=read('migrations/'+n+'.sql'),down=read('rollback/'+n+'.sql'),dry=read('dryrun/'+n+'.dryrun.sql');
const flows=read('migrations/20261119160300_flowme_tu_flows_v1.sql');
const body=(src:string,name:string,tag:string)=>{
  const at=src.indexOf('function '+name+'(');assert.ok(at>=0,name);
  const a=src.indexOf(tag,at)+tag.length,b=src.indexOf(tag,a);assert.ok(b>a,name);return src.slice(a,b);
};
const ANCHOR_RULE=` if op->>'kind' in ('task.move','conflict.resolve') and exists(
  select 1 from flowme_private.tu_tasks_v1 t join flowme_private.tu_flow_imports_v1 i on i.owner_id=t.owner_id and i.id=t.origin->>'import_id'
   where t.owner_id=actor and t.id=target_id and jsonb_build_array(t.do_unit,t.do_date,t.do_time) is distinct from prior_when and i.flow_ref#>>'{flow,anchor}'='last'
   and i.flow_ref->>'undone'='false' and i.anchor_date<t.do_date)
 then raise exception using errcode='TU001',message='date';end if;
`;

test('anon gets exactly the two public functions and nothing else (no schema usage, no table, no other role)',()=>{
  const grants=[...up.matchAll(/grant ([a-z ,]+) on (function|table|schema|all \w+ in schema) ([^\n;]+) to ([a-z_, ]+);/g)].map(m=>[m[1],m[3],m[4]]);
  assert.deepEqual(grants,[['execute','public.flowme_tu_flow_public_v1(text,text)','anon'],['execute','public.flowme_tu_flow_importers_v1(text)','anon']]);
  assert.doesNotMatch(up,/grant usage|grant select|grant all|alter default privileges|create policy|disable row level security/i);
  for(const fn of ['public.flowme_tu_flow_public_v1(text,text)','public.flowme_tu_flow_importers_v1(text)','flowme_private.tu_flow_importers_v1(text)','flowme_private.tu_operation_internal_v1(jsonb,jsonb)'])
    assert.ok(up.includes('revoke all on function '+fn+' from public,anon,authenticated,service_role;'),fn);
  assert.doesNotMatch(up.replace(/--[^\n]*/g,''),/flowme_tu_flow_(read|publish)_v1/,'the signed-in read and the writer are untouched');
});

test('public wrappers: security definer, empty search_path, id shape checked before any read',()=>{
  const uuid='[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
  assert.ok(up.includes("create or replace function public.flowme_tu_flow_public_v1(flow_id text,version_id text default null) returns jsonb language sql stable security definer set search_path=''"));
  assert.ok(up.includes(`select case when flow_id ~ '^flow-${uuid}$' and (version_id is null or version_id ~ '^fver-${uuid}$')\n  then flowme_private.tu_flow_public_v1(flow_id,version_id) end;`));
  assert.ok(up.includes("create function public.flowme_tu_flow_importers_v1(flow_id text) returns integer language sql stable security definer set search_path=''"));
  assert.ok(up.includes(`select case when c.n>=3 then c.n end\n  from (select case when flow_id ~ '^flow-${uuid}$' then flowme_private.tu_flow_importers_v1(flow_id) end as n) c;`),
    'anon never gets fewer than 3 (Codex P2-3); the private counter stays exact');
});

test('importers: a number of other accounts, not undone, only while the Flow is readable',()=>{
  const counter=body(up,'flowme_private.tu_flow_importers_v1','$count$');
  assert.match(up,/create function flowme_private\.tu_flow_importers_v1\(source_flow text\) returns integer language sql stable security definer set search_path='' set row_security=off/);
  assert.match(counter,/count\(distinct i\.owner_id\)::integer/);
  assert.match(counter,/i\.owner_id<>h\.owner_id and i\.flow_ref->>'undone'='false'/);
  assert.match(counter,/where h\.id=source_flow and not h\.archived and v\.status='published' and v\.id=h\.current_version_id/);
  assert.match(counter,/^\s*select \(select count\(distinct i\.owner_id\)::integer from/,'one number is the only output');
  assert.doesNotMatch(counter,/jsonb_|title|memo|summary/,'no text or row leaves the counter');
  assert.match(up,/create index tu_flow_imports_by_flow_v1 on flowme_private\.tu_flow_imports_v1\(\(flow_ref#>>'\{flow,flowId\}'\)\);/);
});

test('what anon can see is the unchanged projection: these keys and no others',()=>{
  assert.doesNotMatch(up,/tu_flow_project_v1\(|function flowme_private\.tu_flow_public_v1/,'projection and private reader not redefined');
  const projection=body(flows,'flowme_private.tu_flow_project_v1','$pub$');
  const top=projection.slice(projection.indexOf('jsonb_build_object(')+19,projection.indexOf("'steps'"));
  assert.deepEqual([...top.matchAll(/(?<![>\w])'(\w+)',/g)].map(m=>m[1]),['flowId','versionId','number','publishedAt','title','summary','anchor','authorLabel','source','kind','label','url']);
  const step=projection.slice(projection.indexOf("'steps'"));
  for(const key of ['id','title','description','completion','sourceUrl','caution','when','unit','offset','time','dueOffset','subchecks','repeat','count','untilOffset','rule'])
    assert.match(step,new RegExp(`'${key}',`),key);
  assert.doesNotMatch(projection,/owner_id'|'owner|ext'|'ext|author_id|email|memo/,'no owner, ext or private field');
  assert.match(projection,/v\.status='published' and v\.id=h\.current_version_id/);assert.match(projection,/not h\.archived/);
});

test('moving past the anchor: the operation is the deployed one minus exactly that check',()=>{
  const deployed=body(flows,'flowme_private.tu_operation_internal_v1','$guard$');
  assert.equal(deployed.split(ANCHOR_RULE).length,2);
  const opened=body(up,'flowme_private.tu_operation_internal_v1','$guard$');
  assert.equal(opened.replace(/ -- 11\/23 \(owner approval\)[^\n]*\n/,''),deployed.replace(ANCHOR_RULE,''));
  assert.doesNotMatch(opened,/anchor_date<t\.do_date|message='date'/);
  assert.match(opened,/update flowme_private\.tu_tasks_v1 t set moved_by_hand=coalesce\(undo_manual,true\)/,'the moved-by-hand mark stays');
  assert.match(up,/create or replace function flowme_private\.tu_operation_internal_v1\(op jsonb,mark jsonb\) returns jsonb language plpgsql volatile security invoker set search_path=''/);
});

test('rollback restores the deployed bodies exactly, closes anon and drops what was added',()=>{
  assert.equal(body(down,'flowme_private.tu_operation_internal_v1','$guard$'),body(flows,'flowme_private.tu_operation_internal_v1','$guard$'));
  assert.equal(body(down,'public.flowme_tu_flow_public_v1','$pub$'),body(flows,'public.flowme_tu_flow_public_v1','$pub$'));
  assert.match(down,/public\.flowme_tu_flow_public_v1\(flow_id text,version_id text default null\) returns jsonb language sql stable security invoker/);
  assert.ok(down.includes('revoke all on function public.flowme_tu_flow_public_v1(text,text) from public,anon,authenticated,service_role;'));
  for(const s of ['drop function if exists public.flowme_tu_flow_importers_v1(text);','drop function if exists flowme_private.tu_flow_importers_v1(text);','drop index if exists flowme_private.tu_flow_imports_by_flow_v1;'])
    assert.ok(down.includes(s),s);
  assert.doesNotMatch(down,/to anon/);
  for(const sql of [up,down])assert.match(sql,/commit;\s*\n\s*notify pgrst, 'reload schema';\s*$/);
});

test('dry run: the same statements in one transaction, checked as anon, always undone with DRYRUN_OK',()=>{
  const statements=up.slice(up.indexOf('-- 1. Public read'),up.indexOf('\ncommit;'));
  assert.ok(dry.includes(statements.trim()),'dry run carries the migration body verbatim');
  assert.match(dry,/^begin;$/m);assert.doesNotMatch(dry,/^commit;/m);
  assert.match(dry,/raise exception 'DRYRUN_OK';\nend;\$check\$;\nrollback;\n$/);
  assert.match(dry,/set local role anon;got:=public\.flowme_tu_flow_public_v1\(f\.id,null\)/);
  assert.match(dry,/raise exception 'anon read a private table';\s*exception when insufficient_privilege then null;/);
  assert.doesNotMatch(dry.slice(dry.indexOf('do $check$')),/insert into|update |delete from/i,'no fixture rows on the real database');
  // Codex P2-4: an empty answer fails, NULL never slips through a comparison, and the floor is checked.
  assert.match(dry,/if got is null or jsonb_typeof\(got\) is distinct from 'object' then raise exception 'a readable Flow answered nothing'/);
  assert.match(dry,/from jsonb_object_keys\(got\) k\) is distinct from array\[/);
  assert.doesNotMatch(dry,/\)\s*<>\s*array\[/);
  assert.match(dry,/if n is not null and n<3 then raise exception 'importers below 3 reached anon'/);
});

test('success paths are checked on synthetic rows for a disposable database only, and never kept (Codex P2-4)',()=>{
  const fx=read('dryrun/'+n+'.fixture.sql');
  assert.match(fx,/^-- Only for a disposable database, AFTER /);
  assert.match(fx,/^begin;$/m);assert.match(fx,/raise exception 'FIXTURE_OK';\nend;\$fixture\$;\nrollback;\n$/);
  for(const check of ['current version not served','explicit current version not served','previous version served','unknown Flow answered',
    'withdrawn Flow answered','draft-only Flow answered','expected 3 (author skipped, one account once, undone skipped)',
    'fewer than 3 importers reached anon','private exact count lost','withdrawing did not close the Flow','ext or owner id in the public answer'])
    assert.ok(fx.includes(check),check);
  // Codex r2: the disposable-database mark is checked before the first write, so a run on the real database writes nothing.
  const guard=fx.indexOf("if current_setting('flowme.fixture_db',true) is distinct from 'yes' then"),firstWrite=fx.search(/insert into|update |delete from/i);
  assert.ok(guard>0&&firstWrite>guard,'mark check comes before the first write');
  assert.match(fx.slice(guard,firstWrite),/raise exception 'FIXTURE_REFUSED: [^']*';\s*end if;/);
  assert.doesNotMatch(fx,/set_config\('flowme\.fixture_db'|set (local )?flowme\.fixture_db/i,'the file never marks itself');
  assert.match(read('approval/step6-close-public-read.sql'),/revoke execute on function public\.flowme_tu_flow_importers_v1\(text\) from anon;/,'the emergency close also closes the count');
});
