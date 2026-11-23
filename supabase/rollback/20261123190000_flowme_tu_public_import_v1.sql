-- Undo 20261123190000_flowme_tu_public_import_v1: anon loses both public functions, the counter and its index go, and the two replaced functions get
-- the exact bodies from 20261119160300_flowme_tu_flows_v1 back (the anchor-date check returns). Tasks already moved past
-- an anchor stay where they are; only later moves are checked again.
begin;
set local lock_timeout='2s';

revoke all on function public.flowme_tu_flow_importers_v1(text) from public,anon,authenticated,service_role;
drop function if exists public.flowme_tu_flow_importers_v1(text);
drop function if exists flowme_private.tu_flow_importers_v1(text);
drop index if exists flowme_private.tu_flow_imports_by_flow_v1;

create or replace function public.flowme_tu_flow_public_v1(flow_id text,version_id text default null) returns jsonb language sql stable security invoker set search_path=''
as $pub$ select flowme_private.tu_flow_public_v1(flow_id,version_id);$pub$;
revoke all on function public.flowme_tu_flow_public_v1(text,text) from public,anon,authenticated,service_role;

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
 if op->>'kind' in ('task.move','conflict.resolve') and exists(
  select 1 from flowme_private.tu_tasks_v1 t join flowme_private.tu_flow_imports_v1 i on i.owner_id=t.owner_id and i.id=t.origin->>'import_id'
   where t.owner_id=actor and t.id=target_id and jsonb_build_array(t.do_unit,t.do_date,t.do_time) is distinct from prior_when and i.flow_ref#>>'{flow,anchor}'='last'
   and i.flow_ref->>'undone'='false' and i.anchor_date<t.do_date)
 then raise exception using errcode='TU001',message='date';end if;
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
