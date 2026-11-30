-- Read-only post-apply verification of 20261130180000_flowme_tu_ongoing_start_clamp_v1. Changes nothing.
begin read only;
set local search_path=pg_catalog;
do $guard$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p
    where p.oid=to_regprocedure('flowme_private.tu_task_ongoing_op_v1(jsonb,jsonb)');
  if got is distinct from '7c01e4611e10ab142b43a8569066521d' then
    raise exception 'BASE_CHANGED tu_task_ongoing_op_v1(jsonb,jsonb) expected 7c01e4611e10ab142b43a8569066521d got %',got;
  end if;
end;
$guard$;
do $acl$
begin
  if exists(select from (values ('anon'),('authenticated'),('service_role')) actor(role_name)
       where has_function_privilege(actor.role_name,'flowme_private.tu_task_ongoing_op_v1(jsonb,jsonb)','execute')) then
    raise exception 'ONGOING_ACL_CHANGED';
  end if;
end;
$acl$;
-- Rows whose start is after the day they became 하는 중 (written before this clamp); the app reads them as today.
select count(*) as future_starts from flowme_private.tu_tasks_v1 t
 where t.ext ? 'ongoing' and flowme_private.tu_ongoing_valid_v1(t.ext->'ongoing')
   and (t.ext#>>'{ongoing,started_on}')::date > (t.ext#>>'{ongoing,active_since}')::date;
rollback;
