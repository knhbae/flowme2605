-- Dry run of 20261123190000_flowme_tu_public_import_v1 against the real database: applies the change inside one transaction, checks it as anon on the
-- existing rows (counts and shapes only, no text is returned), then always undoes everything with DRYRUN_OK.
-- Expected end: ERROR:  DRYRUN_OK. Any other error is a failure. Writes no fixture rows.
-- Run with psql -v ON_ERROR_STOP=1 -f: psql stops at DRYRUN_OK and the closing connection rolls back. A client that sends
-- the file as one simple query never reaches the final ROLLBACK, so it must roll back or disconnect itself.
-- Production has no readable Flow yet (11/23), so the success path is checked by the .fixture.sql file on a disposable
-- database; here every existing Flow is checked as it is.
begin;
set local lock_timeout='2s';
set local statement_timeout='60s';

-- 1. Public read for anyone with the link (anon). Only a published, current, not archived version, through the
--    unchanged projection flowme_private.tu_flow_project_v1: flowId, versionId, number, publishedAt, title, summary,
--    anchor, authorLabel, source{kind,label,url}, steps[]{id,title,description,completion,sourceUrl,caution,when{unit,offset},
--    time,dueOffset,subchecks[]{id,title},repeat{count,untilOffset,rule}}. No owner id, account, draft, import or task.
--    The wrapper becomes security definer (as supabase/approval/step6-open-public-read.sql did) so anon needs no access to
--    flowme_private; malformed ids answer null before any table is read.
create or replace function public.flowme_tu_flow_public_v1(flow_id text,version_id text default null) returns jsonb language sql stable security definer set search_path=''
as $pub$ select case when flow_id ~ '^flow-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' and (version_id is null or version_id ~ '^fver-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
  then flowme_private.tu_flow_public_v1(flow_id,version_id) end;$pub$;
revoke all on function public.flowme_tu_flow_public_v1(text,text) from public,anon,authenticated,service_role;
grant execute on function public.flowme_tu_flow_public_v1(text,text) to anon;

-- "N명이 가져갔어요": accounts other than the author that imported this Flow and did not undo it. A number only, and only
-- while the Flow is readable (null otherwise, so it does not reveal unpublished Flows). anon never sees fewer than 3
-- (Codex security review P2-3): with a link shared among a few people, 0-2 would tell who took it. The exact count stays
-- in the private function.
create index tu_flow_imports_by_flow_v1 on flowme_private.tu_flow_imports_v1((flow_ref#>>'{flow,flowId}'));
create function flowme_private.tu_flow_importers_v1(source_flow text) returns integer language sql stable security definer set search_path='' set row_security=off
as $count$
 select (select count(distinct i.owner_id)::integer from flowme_private.tu_flow_imports_v1 i
          where i.flow_ref#>>'{flow,flowId}'=h.id and i.owner_id<>h.owner_id and i.flow_ref->>'undone'='false')
  from flowme_private.tu_flows_v1 h join flowme_private.tu_flow_versions_v1 v on v.owner_id=h.owner_id and v.flow_id=h.id
  where h.id=source_flow and not h.archived and v.status='published' and v.id=h.current_version_id;
$count$;
revoke all on function flowme_private.tu_flow_importers_v1(text) from public,anon,authenticated,service_role;
create function public.flowme_tu_flow_importers_v1(flow_id text) returns integer language sql stable security definer set search_path=''
as $count$ select case when c.n>=3 then c.n end
  from (select case when flow_id ~ '^flow-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then flowme_private.tu_flow_importers_v1(flow_id) end as n) c;$count$;
revoke all on function public.flowme_tu_flow_importers_v1(text) from public,anon,authenticated,service_role;
grant execute on function public.flowme_tu_flow_importers_v1(text) to anon;

-- 2. Moving an imported task past the anchor date. Until now a normal move (task.move / conflict.resolve) of a task from a
--    Flow counted back from its anchor ('last') was refused with TU001 'date' once it landed after the anchor date.
--    Same function from 20261119160300 without that one check; the moved_by_hand mark is kept.
create or replace function flowme_private.tu_operation_internal_v1(op jsonb,mark jsonb) returns jsonb language plpgsql volatile security invoker set search_path=''
as $guard$
declare actor uuid:=auth.uid(); target_id text:=op->>'id'; prior_when jsonb;old_manual boolean; undo_manual boolean;answer jsonb;
begin
 if op->>'kind'='conflict.resolve' then
  select c.entity_id into target_id from flowme_private.tu_conflicts_v1 c where c.owner_id=actor and c.id=op->>'id' and c.grp='when';
 end if;
 if op->>'kind' in ('task.move','conflict.resolve') then
  select jsonb_build_array(t.do_unit,t.do_date,t.do_time),t.moved_by_hand into prior_when,old_manual from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=target_id;
 end if;
 answer:=flowme_private.tu_operation_before_flow_v1(op,mark);
 -- 11/23 (owner approval): a task imported from a Flow may now be moved past the Flow's anchor date.
 if op->>'kind' in ('task.move','conflict.resolve') and old_manual is not null then
  if op ? 'undoOf' then select (o.effect->>'manualBefore')::boolean into undo_manual from flowme_private.tu_ops_v1 o where o.owner_id=actor and o.op_id=op->>'undoOf';end if;
  update flowme_private.tu_tasks_v1 t set moved_by_hand=coalesce(undo_manual,true) where t.owner_id=actor and t.id=target_id
    and jsonb_build_array(t.do_unit,t.do_date,t.do_time) is distinct from prior_when
    and exists(select 1 from flowme_private.tu_flow_imports_v1 i where i.owner_id=t.owner_id and i.id=t.origin->>'import_id' and i.flow_ref->>'undone'='false');
  if found then answer:=jsonb_set(answer,'{effect}',coalesce(nullif(answer->'effect','null'::jsonb),'{}'::jsonb)||jsonb_build_object('manualBefore',old_manual));end if;
 end if;
 return answer;
end;$guard$;
revoke all on function flowme_private.tu_operation_internal_v1(jsonb,jsonb) from public,anon,authenticated,service_role;

do $check$
declare f record; got jsonb; n integer; readable integer:=0; t record; fn text;
begin
 -- anon: exactly the two public functions; nothing else in this area, no schema usage, no table.
 if not has_function_privilege('anon','public.flowme_tu_flow_public_v1(text,text)','execute') then raise exception 'anon cannot read';end if;
 if not has_function_privilege('anon','public.flowme_tu_flow_importers_v1(text)','execute') then raise exception 'anon cannot count';end if;
 if has_function_privilege('authenticated','public.flowme_tu_flow_importers_v1(text)','execute') then raise exception 'authenticated got the counter';end if;
 foreach fn in array array['public.flowme_tu_flow_read_v1(text,text,text)','public.flowme_tu_flow_publish_v1(text,text)',
   'flowme_private.tu_flow_public_v1(text,text)','flowme_private.tu_flow_project_v1(text,text)','flowme_private.tu_flow_importers_v1(text)',
   'flowme_private.tu_operation_internal_v1(jsonb,jsonb)'] loop
  if has_function_privilege('anon',fn,'execute') then raise exception 'anon can execute %',fn;end if;
 end loop;
 if has_schema_privilege('anon','flowme_private','USAGE') then raise exception 'anon has flowme_private usage';end if;
 for t in select c.oid::regclass::text rel from pg_class c join pg_namespace s on s.oid=c.relnamespace where s.nspname='flowme_private' and c.relkind in ('r','v','m','p') loop
  if has_table_privilege('anon',t.rel,'select') then raise exception 'anon can select %',t.rel;end if;
 end loop;
 if (select prosecdef from pg_proc where oid='flowme_private.tu_operation_internal_v1(jsonb,jsonb)'::regprocedure) then raise exception 'operation became definer';end if;
 if position('i.anchor_date<t.do_date' in (select prosrc from pg_proc where oid='flowme_private.tu_operation_internal_v1(jsonb,jsonb)'::regprocedure))>0 then raise exception 'anchor rule still there';end if;
 if to_regclass('flowme_private.tu_flow_imports_by_flow_v1') is null then raise exception 'index missing';end if;
 -- As anon, on every existing Flow: drafts, withdrawn and archived Flows answer null; readable ones only the projection keys.
 for f in select h.id,h.owner_id,flowme_private.tu_flow_project_v1(h.id,null) is not null as can from flowme_private.tu_flows_v1 h loop
  set local role anon;got:=public.flowme_tu_flow_public_v1(f.id,null);n:=public.flowme_tu_flow_importers_v1(f.id);reset role;
  if f.can then
   readable:=readable+1;
   -- Codex P2-4: an empty answer for a readable Flow is a failure, and NULL keys never pass a comparison.
   if got is null or jsonb_typeof(got) is distinct from 'object' then raise exception 'a readable Flow answered nothing';end if;
   if (select array_agg(k order by k collate "C") from jsonb_object_keys(got) k) is distinct from array['anchor','authorLabel','flowId','number','publishedAt','source','steps','summary','title','versionId']::text[] then raise exception 'unexpected keys for a readable Flow';end if;
   if position(f.owner_id::text in got::text)>0 then raise exception 'owner id in the public answer';end if;
   if n is not null and n<3 then raise exception 'importers below 3 reached anon';end if;
  elsif got is not null or n is not null then raise exception 'an unreadable Flow answered anon';end if;
 end loop;
 set local role anon;
 if public.flowme_tu_flow_public_v1('flow-00000000-0000-4000-8000-000000000000',null) is not null
  or public.flowme_tu_flow_public_v1('x'' or true --',null) is not null or public.flowme_tu_flow_public_v1(repeat('a',100000),null) is not null
  or public.flowme_tu_flow_public_v1('flow-00000000-0000-4000-8000-000000000000','not-a-version') is not null
  or public.flowme_tu_flow_importers_v1('flow-00000000-0000-4000-8000-000000000000') is not null then raise exception 'unknown or malformed id answered';end if;
 begin perform 1 from flowme_private.tu_flows_v1 limit 1;raise exception 'anon read a private table';
 exception when insufficient_privilege then null;end;
 reset role;
 raise notice 'flows checked: %, readable now: %',(select count(*) from flowme_private.tu_flows_v1),readable;
 raise exception 'DRYRUN_OK';
end;$check$;
rollback;
