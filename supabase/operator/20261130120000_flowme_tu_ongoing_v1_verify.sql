-- Read-only post-apply verification of 20261130120000_flowme_tu_ongoing_v1 ('하는 중' 1단계). Changes nothing.
begin read only;
set local search_path=pg_catalog;
do $guard$
declare r record; got text;
begin
  for r in select * from (values
      ('tu_operation_internal_v1(jsonb,jsonb)','6c0f17dbccd1f58c918b6716a966fe5f'),
      ('tu_ongoing_valid_v1(jsonb)','2cf4d650909edfb88a22c0d538662363'),
      ('tu_task_ongoing_op_v1(jsonb,jsonb)','9ee301842565175d564015aa9f96dc99'),
      ('tu_record_note_op_v2(jsonb,jsonb)','4106e2ffbecec11dc614574ffe681890')
    ) v(signature,applied_md5) loop
    select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p
      where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if got is distinct from r.applied_md5 then
      raise exception 'BASE_CHANGED % expected % got %',r.signature,r.applied_md5,got;
    end if;
  end loop;
  -- The role list gets its own alias: r is the loop's record variable here (Codex 11/30 isolated-DB run).
  if exists(select from (values ('anon'),('authenticated'),('service_role')) actor(role_name)
       where has_function_privilege(actor.role_name,'flowme_private.tu_task_ongoing_op_v1(jsonb,jsonb)','execute')
          or has_function_privilege(actor.role_name,'flowme_private.tu_ongoing_valid_v1(jsonb)','execute')) then
    raise exception 'ONGOING_ACL_CHANGED';
  end if;
end;
$guard$;
-- Data: every ext.ongoing is well formed, on a live or trashed top-level task with no date. Expect 0 in each bad_* column.
select count(*) filter (where t.ext ? 'ongoing') as ongoing_rows,
       count(*) filter (where t.ext ? 'ongoing' and t.status='open' and t.deleted_at is null) as ongoing_open,
       count(*) filter (where t.ext ? 'ongoing' and not flowme_private.tu_ongoing_valid_v1(t.ext->'ongoing')) as bad_shape,
       count(*) filter (where t.ext ? 'ongoing' and t.do_unit<>'none') as bad_dated,
       count(*) filter (where t.ext ? 'ongoing' and t.parent_id is not null) as bad_subtask
  from flowme_private.tu_tasks_v1 t;
-- Receipts: task.ongoing answers by action and result (undo receipts carry no effect; applied ones carry before/after).
select o.payload->>'action' as action, o.result, count(*) as receipts,
       count(*) filter (where o.result='applied' and o.payload->>'action'<>'undo' and not coalesce(o.effect ? 'before' and o.effect ? 'after', false)) as bad_effect
  from flowme_private.tu_ops_v1 o where o.kind='task.ongoing'
 group by 1,2 order by 1,2;
rollback;
