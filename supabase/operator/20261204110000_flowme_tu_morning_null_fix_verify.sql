-- Read-only check for 20261204110000_flowme_tu_morning_null_fix. Changes nothing (begin read only … rollback).
-- Run before apply (PASS_BASE) and after (PASS_APPLIED). BASE_CHANGED means prod drifted: stop.
--   base    89b07f59c3fdc28af52d04d4b3409d66  (20261204100000)
--   applied 21445e5c7b3ab430f443de525b897cc9  (20261204110000)
begin read only;
set local search_path=pg_catalog;
select 'tu_morning_rows_internal_v1(uuid,date)|' || case md5(replace(p.prosrc,E'\r',''))
         when '89b07f59c3fdc28af52d04d4b3409d66' then 'PASS_BASE|'
         when '21445e5c7b3ab430f443de525b897cc9' then 'PASS_APPLIED|'
         else 'BASE_CHANGED|' end || md5(replace(p.prosrc,E'\r',''))
  from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_morning_rows_internal_v1(uuid,date)');
-- Attributes as before: language sql, stable, security definer, search_path ''.
select 'attributes|' || case when l.lanname = 'sql' and p.provolatile = 's' and p.prosecdef
         and p.proconfig = array['search_path=""'] then 'PASS' else 'CHANGED' end
       || '|' || l.lanname || '|' || p.provolatile || '|' || p.prosecdef || '|' || coalesce(array_to_string(p.proconfig, ','), '')
  from pg_proc p join pg_language l on l.oid = p.prolang
 where p.oid=to_regprocedure('flowme_private.tu_morning_rows_internal_v1(uuid,date)');
-- No client role may run it (the morning push calls it from the server's own role).
select 'acl|' || case when exists(select from (values ('anon'),('authenticated'),('service_role')) r(role_name)
         where has_function_privilege(r.role_name,'flowme_private.tu_morning_rows_internal_v1(uuid,date)','execute'))
       then 'CHANGED' else 'PASS' end;
-- The rows the fix counts again: open top-level tasks with own_values NULL, and how many of them are past their due date
-- or (no due date) their day/week/month/year as of today in Seoul (overdue for the morning push after apply).
select 'null_own_values_open|' || count(*)
       || '|overdue_now|' || count(*) filter (where t.due_date < (now() at time zone 'Asia/Seoul')::date
         or (t.due_date is null and t.do_date is not null and case t.do_unit
           when 'day' then t.do_date when 'week' then t.do_date + 6
           when 'month' then (date_trunc('month', t.do_date) + interval '1 month - 1 day')::date
           when 'year' then (date_trunc('year', t.do_date) + interval '1 year - 1 day')::date end < (now() at time zone 'Asia/Seoul')::date))
  from flowme_private.tu_tasks_v1 t
 where t.own_values is null and t.deleted_at is null and t.parent_id is null and t.status = 'open';
rollback;
