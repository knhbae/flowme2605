-- Read-only check for 20261205090000_flowme_tu_morning_subtasks. Changes nothing (begin read only … rollback).
-- Run before apply (PASS_BASE) and after (PASS_APPLIED). BASE_CHANGED means prod drifted: stop.
--   base    21445e5c7b3ab430f443de525b897cc9  (20261204110000)
--   applied 48e3db00a94964f570523d5678f063cc  (20261205090000)
begin read only;
set local search_path=pg_catalog;
select 'tu_morning_rows_internal_v1(uuid,date)|' || case md5(replace(p.prosrc,E'\r',''))
         when '21445e5c7b3ab430f443de525b897cc9' then 'PASS_BASE|'
         when '48e3db00a94964f570523d5678f063cc' then 'PASS_APPLIED|'
         else 'BASE_CHANGED|' end || md5(replace(p.prosrc,E'\r',''))
  from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_morning_rows_internal_v1(uuid,date)');
-- Attributes as before: language sql, stable, security definer, search_path '', returns jsonb.
select 'attributes|' || case when l.lanname = 'sql' and p.provolatile = 's' and p.prosecdef
         and p.proconfig = array['search_path=""'] and p.prorettype = 'jsonb'::regtype then 'PASS' else 'CHANGED' end
       || '|' || l.lanname || '|' || p.provolatile || '|' || p.prosecdef || '|' || coalesce(array_to_string(p.proconfig, ','), '')
       || '|' || p.prorettype::regtype || '|' || pg_get_userbyid(p.proowner)
  from pg_proc p join pg_language l on l.oid = p.prolang
 where p.oid=to_regprocedure('flowme_private.tu_morning_rows_internal_v1(uuid,date)');
-- No client role may run it (the morning push calls it from the server's own role).
select 'acl|' || case when exists(select from (values ('anon'),('authenticated'),('service_role')) r(role_name)
         where has_function_privilege(r.role_name,'flowme_private.tu_morning_rows_internal_v1(uuid,date)','execute'))
       then 'CHANGED' else 'PASS' end;
-- The rows the change adds: open own-dated subtasks with a live parent (counts only, no text), and how many are on
-- today (Seoul) or due today.
select 'own_dated_open|' || count(*)
       || '|today_or_due_today|' || count(*) filter (where (t.do_unit = 'day' and t.do_date = (now() at time zone 'Asia/Seoul')::date)
         or t.due_date = (now() at time zone 'Asia/Seoul')::date)
  from flowme_private.tu_tasks_v1 t
  join flowme_private.tu_tasks_v1 p on p.owner_id = t.owner_id and p.id = t.parent_id and p.deleted_at is null
 where t.deleted_at is null and t.status = 'open' and t.do_unit <> 'none' and t.do_date is not null;
rollback;
