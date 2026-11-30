-- Rollback of 20261130120000_flowme_tu_ongoing_v1 ('하는 중' 1단계). Turn the app's ONGOING_WRITE off first.
-- Restores tu_operation_internal_v1 to its 20261127100000 body and removes the two new functions. Rows keep ext.ongoing
-- (an older build reads them as undated tasks; every task write keeps ext) and tu_ops_v1 keeps its task.ongoing receipts, so a
-- resent op still answers from its receipt. A new task.ongoing after this answers rejected (shape) and stays held on the device.
begin;
set local search_path=pg_catalog;
do $guard$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p
    where p.oid=to_regprocedure('flowme_private.tu_operation_internal_v1(jsonb,jsonb)');
  if got is distinct from '6c0f17dbccd1f58c918b6716a966fe5f' and got is distinct from '34e363bd59aeca3ec6ac810e0d458766' then
    raise exception 'BASE_CHANGED tu_operation_internal_v1(jsonb,jsonb) expected 6c0f17dbccd1f58c918b6716a966fe5f or 34e363bd59aeca3ec6ac810e0d458766 got %',got;
  end if;
end;
$guard$;

create or replace function flowme_private.tu_operation_internal_v1(op jsonb,mark jsonb) returns jsonb language plpgsql volatile security invoker set search_path=''
as $guard$
declare actor uuid:=auth.uid(); target_id text:=op->>'id'; prior_when jsonb;old_manual boolean; undo_manual boolean;answer jsonb;
begin
 if op->>'kind' in ('note.put','note.delete','note.undo') then
   return flowme_private.tu_record_note_op_v2(op,mark);
 end if;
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

drop function if exists flowme_private.tu_task_ongoing_op_v1(jsonb,jsonb);
drop function if exists flowme_private.tu_ongoing_valid_v1(jsonb);

do $after$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p
    where p.oid=to_regprocedure('flowme_private.tu_operation_internal_v1(jsonb,jsonb)');
  if got is distinct from '34e363bd59aeca3ec6ac810e0d458766' then raise exception 'ROLLBACK_BODY % ',got; end if;
end;
$after$;
commit;
