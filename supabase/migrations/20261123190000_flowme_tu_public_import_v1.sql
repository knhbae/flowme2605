-- FlowMe TU: public Flow read and the Flow import server changes (owner approval 2026-11-23: public Flow pages without
-- sign-in "승인", the three import server changes "승인"). Not applied by this change; the operator dry-runs, then applies.
--
-- Changes
--   public.flowme_tu_flow_public_v1(text,text)      anon may execute (security definer, id shape checked)
--   public.flowme_tu_flow_importers_v1(text)        new, anon: number of other accounts that imported a readable Flow
--   flowme_private.tu_flow_importers_v1(text)       new, private counter behind it
--   flowme_private.tu_flow_imports_v1               new expression index on flow_ref->flow->flowId (for the counter)
--   flowme_private.tu_operation_internal_v1         imported tasks may move past the anchor date
-- Not in SQL (app server only, no DB change needed):
--   the app gates FLOWME_ALPHA_TU_PUBLIC / FLOWME_ALPHA_TU_PUBLIC_APPROVAL, the TS anchor limits in flow-import.ts, and the
--   anchor name (stored as folder.ext.baseName through the signed flowme_tu_flow_publish_v1 plan, which already writes ext).
-- anon gets no schema usage, no table access and no other function. flowme_tu_flow_read_v1 / _publish_v1 stay authenticated.
-- Emergency close: supabase/approval/step6-close-public-read.sql (closes the public read and, since 11/23, the count).

begin;
set local lock_timeout='2s';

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

commit;

notify pgrst, 'reload schema';
