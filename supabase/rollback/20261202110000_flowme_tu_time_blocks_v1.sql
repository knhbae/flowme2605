-- Rollback of 20261202110000_flowme_tu_time_blocks_v1: block writes stop (tu_operation_internal_v1 back to its 20261130120000 body, so block.put /
-- block.delete are refused as 'shape'; tu_time_block_op_v1 dropped). Kept on purpose: tu_time_blocks_v1 and its rows, and the
-- three replaced readers (tu_account_clear_v1, tu_page_internal_v1, tu_backup_document_v1): they only add the kept table to pulls, backups and the account-erase
-- allowlist, so account deletion and backup stay correct while the rows exist. Reapply restores writes; no row changes here.
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $guard$
declare r record; got text;
begin
  for r in select * from (values
      ('tu_operation_internal_v1(jsonb,jsonb)','29c1a5808f0f07394ba912bba07edf67','6c0f17dbccd1f58c918b6716a966fe5f'),
      ('tu_account_clear_v1()','2d59b4fad4cf3330c85e4b3e1646c485','2d59b4fad4cf3330c85e4b3e1646c485'),
      ('tu_page_internal_v1(bigint,bigint,integer,boolean)','5822ead5975edf3ebd6db5a58ff106ad','5822ead5975edf3ebd6db5a58ff106ad'),
      ('tu_backup_document_v1()','9c9a0dd1fae9db38acb3f063e2a695dc','9c9a0dd1fae9db38acb3f063e2a695dc')
    ) v(signature,base_md5,applied_md5) loop
    select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p
      where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if got is distinct from r.base_md5 and got is distinct from r.applied_md5 then
      raise exception 'BASE_CHANGED % expected % or % got %',r.signature,r.base_md5,r.applied_md5,got;
    end if;
  end loop;
end;
$guard$;

create or replace function flowme_private.tu_operation_internal_v1(op jsonb,mark jsonb) returns jsonb language plpgsql volatile security invoker set search_path=''
as $guard$
declare actor uuid:=auth.uid(); target_id text:=op->>'id'; prior_when jsonb;old_manual boolean; undo_manual boolean;answer jsonb;
 prior_ongoing jsonb; undo_ongoing jsonb; prior_percent int; part_amount numeric; goal_v jsonb; pct int;
begin
 if op->>'kind' in ('note.put','note.delete','note.undo') then
   return flowme_private.tu_record_note_op_v2(op,mark);
 end if;
 if op->>'kind'='task.ongoing' then
   return flowme_private.tu_task_ongoing_op_v1(op,mark);
 end if;
 if op->>'kind'='conflict.resolve' then
  select c.entity_id into target_id from flowme_private.tu_conflicts_v1 c where c.owner_id=actor and c.id=op->>'id' and c.grp='when';
 end if;
 if op->>'kind' in ('task.move','conflict.resolve') then
  select jsonb_build_array(t.do_unit,t.do_date,t.do_time),t.moved_by_hand,
    case when flowme_private.tu_ongoing_valid_v1(t.ext->'ongoing') then t.ext->'ongoing' end
    into prior_when,old_manual,prior_ongoing from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=target_id;
 end if;
 -- 하는 중 1단계 (총괄 11/30): 여기까지 on a 하는 중 task closes the day (done_kind partial) but keeps the task open.
 if op->>'kind'='record.put' and op->>'end'='partial' and not (op ? 'undoOf') then
  select case when flowme_private.tu_ongoing_valid_v1(t.ext->'ongoing') then t.ext->'ongoing' end,t.percent
    into prior_ongoing,prior_percent from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=target_id;
 end if;
 answer:=flowme_private.tu_operation_before_flow_v1(op,mark);
 if op->>'kind'='record.put' and prior_ongoing is not null and answer->>'result' in ('applied','revived') then
  select r.amount into part_amount from flowme_private.tu_day_records_v1 r where r.owner_id=actor and r.task_id=target_id
    and r.day=(op->>'day')::date and r.deleted_at is null and r.done_kind='partial';
  if found then
   select t.own_values->'goal' into goal_v from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=target_id and t.status='done';
   if found then
    -- model/goal.ts goalPercent: floor(amount*100/target), 0..100; none without a goal or a number.
    pct:=case when jsonb_typeof(goal_v->'target')='number' and (goal_v->>'target')::numeric>0 and part_amount is not null
      then greatest(0,least(100,floor(part_amount*100/(goal_v->>'target')::numeric)))::int end;
    update flowme_private.tu_tasks_v1 t set status='open',done_on=null,percent=coalesce(pct,prior_percent)
      where t.owner_id=actor and t.id=target_id;
    update flowme_private.tu_day_records_v1 r set percent=coalesce(pct,r.percent)
      where r.owner_id=actor and r.task_id=target_id and r.day=(op->>'day')::date;
   end if;
  end if;
  return answer;
 end if;
 -- 11/23 (owner approval): a task imported from a Flow may now be moved past the Flow's anchor date.
 if op->>'kind' in ('task.move','conflict.resolve') and old_manual is not null then
  if op ? 'undoOf' then select (o.effect->>'manualBefore')::boolean into undo_manual from flowme_private.tu_ops_v1 o where o.owner_id=actor and o.op_id=op->>'undoOf';end if;
  update flowme_private.tu_tasks_v1 t set moved_by_hand=coalesce(undo_manual,true) where t.owner_id=actor and t.id=target_id
    and jsonb_build_array(t.do_unit,t.do_date,t.do_time) is distinct from prior_when
    and exists(select 1 from flowme_private.tu_flow_imports_v1 i where i.owner_id=t.owner_id and i.id=t.origin->>'import_id' and i.flow_ref->>'undone'='false');
  if found then answer:=jsonb_set(answer,'{effect}',coalesce(nullif(answer->'effect','null'::jsonb),'{}'::jsonb)||jsonb_build_object('manualBefore',old_manual));end if;
 end if;
 -- 하는 중 1단계: a date (an older build's move included) makes it an ordinary task; the move's undo puts the state back.
 if op->>'kind' in ('task.move','conflict.resolve') and answer->>'result' in ('applied','revived') then
  if prior_ongoing is not null then
   update flowme_private.tu_tasks_v1 t set ext=t.ext-'ongoing' where t.owner_id=actor and t.id=target_id and t.do_unit<>'none' and t.ext ? 'ongoing';
   if found and op->>'kind'='task.move' then
    answer:=jsonb_set(answer,'{effect}',coalesce(nullif(answer->'effect','null'::jsonb),'{}'::jsonb)||jsonb_build_object('ongoingBefore',prior_ongoing));
   end if;
  elsif op->>'kind'='task.move' and op ? 'undoOf' then
   select o.effect->'ongoingBefore' into undo_ongoing from flowme_private.tu_ops_v1 o where o.owner_id=actor and o.op_id=op->>'undoOf';
   if flowme_private.tu_ongoing_valid_v1(undo_ongoing) then
    update flowme_private.tu_tasks_v1 t set ext=t.ext||jsonb_build_object('ongoing',undo_ongoing)
     where t.owner_id=actor and t.id=target_id and t.do_unit='none' and not (t.ext ? 'ongoing');
   end if;
  end if;
 end if;
 return answer;
end;$guard$;

drop function if exists flowme_private.tu_time_block_op_v1(jsonb,jsonb);

commit;
