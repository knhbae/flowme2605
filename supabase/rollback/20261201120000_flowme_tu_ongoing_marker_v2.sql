-- Rollback of 20261201120000_flowme_tu_ongoing_marker_v2: both functions back to their production bodies
-- (tu_task_ongoing_op_v1 from 20261130180000, tu_operation_internal_v1 from 20261130120000), copied verbatim.
-- Rows keep what they hold: a 하는 중 that got a date under v2 keeps both (the app reads it; the next move of it ends 하는 중
-- again under the v1 rule). The orchestrator's default is to roll back only the app (ONGOING-MODEL-v2.md §6).
begin;
set local search_path=pg_catalog;
do $rbguard$
declare r record; got text;
begin
  for r in select * from (values
      ('tu_task_ongoing_op_v1(jsonb,jsonb)','b6395a85f41e4d30080ce90fa4d802df','7c01e4611e10ab142b43a8569066521d'),
      ('tu_operation_internal_v1(jsonb,jsonb)','e305e90d1851a9bd572d67a0d070a363','6c0f17dbccd1f58c918b6716a966fe5f')
    ) v(signature,applied_md5,base_md5) loop
    select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p
      where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if got is distinct from r.applied_md5 and got is distinct from r.base_md5 then
      raise exception 'BASE_CHANGED % expected % or % got %',r.signature,r.applied_md5,r.base_md5,got;
    end if;
  end loop;
end;
$rbguard$;

create or replace function flowme_private.tu_task_ongoing_op_v1(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path=''
as $ongoing$
declare
  actor uuid:=auth.uid(); tid text:=op->>'id'; act text:=op->>'action'; n bigint:=(mark->>'s')::bigint;
  task flowme_private.tu_tasks_v1%rowtype; receipt flowme_private.tu_ops_v1%rowtype;
  cur jsonb; nxt jsonb; prior_when jsonb; to_when jsonb; before_state jsonb; e jsonb; after_state jsonb;
  moved_by_other boolean; when_changed boolean; order_changed boolean; account_epoch bigint;
begin
  if not flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at','base','today','action'] ||
       case act when 'return' then array['to','sort_key'] when 'undo' then array['undoOf'] else array[]::text[] end)
     or act is null or act not in ('start','pause','resume','return','undo')
     or not flowme_private.tu_text_internal_v1(op->'id',1,160)
     or not flowme_private.tu_uint_internal_v1(op->'base')
     or not flowme_private.tu_date_internal_v1(op->'today')
     or (act='undo' and not flowme_private.tu_text_internal_v1(op->'undoOf',1,160))
     or (act='return' and not flowme_private.tu_text_internal_v1(op->'sort_key',1,200)) then
    raise exception using errcode='TU001',message='shape';
  end if;
  select a.epoch into account_epoch from flowme_private.tu_accounts_v1 a
    where a.owner_id=actor and a.settings->>'ui_preview'='today-v4';
  if not found then raise exception using errcode='TU001',message='shape'; end if;
  if (op->>'today')::date > (pg_catalog.now() at time zone 'utc')::date + 1 then
    raise exception using errcode='TU001',message='today';
  end if;
  select t.* into task from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=tid for update;
  if not found or task.deleted_at is not null then raise exception using errcode='TU001',message='missing'; end if;
  cur:=case when flowme_private.tu_ongoing_valid_v1(task.ext->'ongoing') then task.ext->'ongoing' end;
  prior_when:=pg_catalog.jsonb_build_object('do_unit',task.do_unit,'do_date',task.do_date,'do_time',task.do_time);
  before_state:=pg_catalog.jsonb_build_object('when',prior_when,'sort_key',task.sort_key,'first_date',task.first_date,
    'ongoing',coalesce(cur,'null'::jsonb));
  moved_by_other:=(task.groups#>>'{when,d}') is distinct from (mark->>'d')
    and coalesce((task.groups#>>'{when,s}')::bigint > (op->>'base')::bigint,false);

  if act='start' then
    if task.parent_id is not null or task.status<>'open' then raise exception using errcode='TU001',message='shape'; end if;
    if cur is not null then return '{"result":"noop"}'::jsonb; end if;
    if moved_by_other or exists(select from flowme_private.tu_conflicts_v1 c where c.owner_id=actor and c.entity='task'
        and c.entity_id=tid and c.grp='when' and c.resolved_at is null) then return '{"result":"kept-other"}'::jsonb; end if;
    nxt:=pg_catalog.jsonb_build_object('mode','active','started_on',least(coalesce(task.first_date,task.do_date,(op->>'today')::date),(op->>'today')::date),
      'active_since',op->>'today');
    when_changed:=task.do_unit<>'none';
    update flowme_private.tu_tasks_v1 t set do_unit='none',do_date=null,do_time=null,
      ext=t.ext||pg_catalog.jsonb_build_object('ongoing',nxt),
      groups=case when when_changed then t.groups||pg_catalog.jsonb_build_object('when',mark) else t.groups end,
      seq=n,updated_at=pg_catalog.now()
      where t.owner_id=actor and t.id=tid;
  elsif act in ('pause','resume') then
    if cur is null then return '{"result":"kept-other"}'::jsonb; end if;
    if (act='pause' and cur->>'mode'='paused') or (act='resume' and cur->>'mode'='active') then return '{"result":"noop"}'::jsonb; end if;
    nxt:=case act when 'pause' then cur||pg_catalog.jsonb_build_object('mode','paused','paused_on',op->>'today')
      else (cur-'paused_on')||pg_catalog.jsonb_build_object('mode','active','active_since',op->>'today') end;
    update flowme_private.tu_tasks_v1 t set ext=t.ext||pg_catalog.jsonb_build_object('ongoing',nxt),seq=n,updated_at=pg_catalog.now()
      where t.owner_id=actor and t.id=tid;
  elsif act='return' then
    if cur is null or moved_by_other then return '{"result":"kept-other"}'::jsonb; end if;
    to_when:=flowme_private.tu_value_internal_v1('when',op->'to');
    if to_when->>'do_unit'='none' then raise exception using errcode='TU001',message='date'; end if;
    order_changed:=task.sort_key is distinct from op->>'sort_key';
    update flowme_private.tu_tasks_v1 t set do_unit=to_when->>'do_unit',do_date=(to_when->>'do_date')::date,
      do_time=(to_when->>'do_time')::time,sort_key=op->>'sort_key',first_date=coalesce(t.first_date,(to_when->>'do_date')::date),
      ext=t.ext-'ongoing',
      groups=t.groups||pg_catalog.jsonb_build_object('when',mark)||case when order_changed then pg_catalog.jsonb_build_object('order',mark) else '{}'::jsonb end,
      seq=n,updated_at=pg_catalog.now()
      where t.owner_id=actor and t.id=tid;
  else
    select o.* into receipt from flowme_private.tu_ops_v1 o where o.owner_id=actor and o.op_id=op->>'undoOf';
    if receipt.kind is distinct from 'task.ongoing' or receipt.result not in ('applied','revived') or receipt.entity_id<>tid
       or receipt.device_id<>mark->>'d' or receipt.epoch<>account_epoch or receipt.payload->>'action'='undo'
       or receipt.effect is null or receipt.effect ? 'undone_by' then
      raise exception using errcode='TU001',message='undo-missing';
    end if;
    e:=receipt.effect;
    -- Only while nobody changed the placement or the state since; records and notes written meanwhile stay as they are.
    if prior_when is distinct from e#>'{after,when}' or coalesce(cur,'null'::jsonb) is distinct from coalesce(e#>'{after,ongoing}','null'::jsonb) then
      return '{"result":"kept-other"}'::jsonb;
    end if;
    -- Only the fields the command changed go back, each only while it still holds what the command wrote: an order (or a
    -- first date) another device set since stays (Codex 11/30: pause, reorder elsewhere, undo must keep that order).
    when_changed:=e#>'{before,when}' is distinct from e#>'{after,when}';
    order_changed:=e#>>'{before,sort_key}' is distinct from e#>>'{after,sort_key}' and task.sort_key is not distinct from e#>>'{after,sort_key}';
    update flowme_private.tu_tasks_v1 t set
      do_unit=case when when_changed then e#>>'{before,when,do_unit}' else t.do_unit end,
      do_date=case when when_changed then (e#>>'{before,when,do_date}')::date else t.do_date end,
      do_time=case when when_changed then (e#>>'{before,when,do_time}')::time else t.do_time end,
      sort_key=case when order_changed then e#>>'{before,sort_key}' else t.sort_key end,
      first_date=case when e#>>'{before,first_date}' is distinct from e#>>'{after,first_date}'
        and t.first_date::text is not distinct from e#>>'{after,first_date}' then (e#>>'{before,first_date}')::date else t.first_date end,
      ext=case when coalesce(e#>'{before,ongoing}','null'::jsonb)='null'::jsonb then t.ext-'ongoing'
        else t.ext||pg_catalog.jsonb_build_object('ongoing',e#>'{before,ongoing}') end,
      groups=t.groups||case when when_changed then pg_catalog.jsonb_build_object('when',mark) else '{}'::jsonb end
        ||case when order_changed then pg_catalog.jsonb_build_object('order',mark) else '{}'::jsonb end,
      seq=n,updated_at=pg_catalog.now()
      where t.owner_id=actor and t.id=tid;
    update flowme_private.tu_ops_v1 o set effect=o.effect||pg_catalog.jsonb_build_object('undone_by',op->>'opId')
      where o.owner_id=actor and o.op_id=receipt.op_id;
    return '{"result":"applied"}'::jsonb;
  end if;
  select pg_catalog.jsonb_build_object('when',pg_catalog.jsonb_build_object('do_unit',t.do_unit,'do_date',t.do_date,'do_time',t.do_time),
      'sort_key',t.sort_key,'first_date',t.first_date,
      'ongoing',coalesce(case when flowme_private.tu_ongoing_valid_v1(t.ext->'ongoing') then t.ext->'ongoing' end,'null'::jsonb))
    into after_state from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=tid;
  return pg_catalog.jsonb_build_object('result','applied','effect',
    pg_catalog.jsonb_build_object('action',act,'before',before_state,'after',after_state));
end;
$ongoing$;
revoke all on function flowme_private.tu_task_ongoing_op_v1(jsonb,jsonb) from public,anon,authenticated,service_role;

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

commit;
