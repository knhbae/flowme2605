-- 20261205090000 (rule A in the morning push): the 08:00 summary also counts and names a subtask with a date of its own,
-- as the app shows it on its day ('↳ 위 할 일'). Mirrors lib/flow/task-unit/compute/subtask-own.ts ownDatedSubtasks:
-- parent_id set, do_unit <> 'none', do_date set, not deleted, not skipped (open, as every row here), and every task above
-- it there and not deleted, with no loop; else it is left out. An undated subtask (its parent's checklist) stays out.
-- Own-dated subtasks go through the same today / due / overdue / first-timed tests as top-level tasks.
-- Only tu_morning_rows_internal_v1 changes. Signature, return type (jsonb: no DROP), language sql stable security
-- definer, search_path '', owner and ACL as 20261204110000 (create or replace keeps owner and grants; the revoke is
-- repeated as before). The JSON keeps every key and type it had; added keys, ignored by the deployed Edge Function:
--   firstDueParent  text|null      the task above firstDue when firstDue is a subtask
--   firstTimed.parent text|null    the same inside firstTimed
--   titleParents    (text|null)[]  one per entry of titles, same order
-- ', id' ends each order by so firstDue/firstDueParent and titles/titleParents name the same rows (sort_key can tie
-- between a subtask and a top-level task); before, ties had no fixed order.
--   base    21445e5c7b3ab430f443de525b897cc9  (20261204110000_flowme_tu_morning_null_fix.sql, applied 12/4)
--   applied 48e3db00a94964f570523d5678f063cc
-- Read-only check before and after: supabase/operator/20261205090000_flowme_tu_morning_subtasks_verify.sql
-- (PASS_BASE before, PASS_APPLIED after). Rollback: supabase/rollback/20261205090000_flowme_tu_morning_subtasks.sql.
-- The guard takes the base or the applied body (running it twice is a no-op); the md5 is read again before commit.
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $guard$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_morning_rows_internal_v1(uuid,date)');
  if got is distinct from '21445e5c7b3ab430f443de525b897cc9' and got is distinct from '48e3db00a94964f570523d5678f063cc' then
    raise exception 'BASE_CHANGED tu_morning_rows_internal_v1(uuid,date) expected 21445e5c7b3ab430f443de525b897cc9 or 48e3db00a94964f570523d5678f063cc got %',got;
  end if;
end;
$guard$;

create or replace function flowme_private.tu_morning_rows_internal_v1(actor uuid, today date)
returns jsonb language sql stable security definer set search_path = ''
as $rows$
  with recursive cand as (
    select t.id, t.parent_id, t.title, t.do_unit, t.do_date, t.do_time, t.due_date, t.sort_key, t.own_values
      from flowme_private.tu_tasks_v1 t
     where t.owner_id = actor and t.deleted_at is null and t.status = 'open'
       and (t.parent_id is null or (t.do_unit <> 'none' and t.do_date is not null))
  ), up as (
    select c.id, c.parent_id as cur, array[c.id] as seen from cand c where c.parent_id is not null
    union all
    select up.id, a.parent_id, up.seen || a.id
      from up join flowme_private.tu_tasks_v1 a on a.owner_id = actor and a.id = up.cur
     where a.deleted_at is null and a.id <> all (up.seen)
  ), live as (
    select c.id, c.title, c.do_unit, c.do_date, c.do_time, c.due_date, c.sort_key, c.own_values, p.title as parent_title
      from cand c left join flowme_private.tu_tasks_v1 p on p.owner_id = actor and p.id = c.parent_id
     where c.parent_id is null or c.id in (select up.id from up where up.cur is null)
  ), today_rows as (
    select * from live where (do_unit = 'day' and do_date = today) or due_date = today
  )
  select pg_catalog.jsonb_build_object(
    'owner', actor,
    'total', (select count(*) from today_rows),
    'due', (select count(*) from live where due_date = today),
    'overdue', (select count(*) from live where not (coalesce(own_values, '{}'::jsonb) ? 'milestone') and (due_date < today or (due_date is null and do_date is not null and case do_unit
        when 'day' then do_date when 'week' then do_date + 6
        when 'month' then (pg_catalog.date_trunc('month', do_date) + interval '1 month - 1 day')::date
        when 'year' then (pg_catalog.date_trunc('year', do_date) + interval '1 year - 1 day')::date end < today))),
    'firstDue', (select title from live where due_date = today order by do_time nulls last, sort_key, id limit 1),
    'firstDueParent', (select parent_title from live where due_date = today order by do_time nulls last, sort_key, id limit 1),
    'firstTimed', (select pg_catalog.jsonb_build_object('time', pg_catalog.to_char(do_time, 'HH24:MI'), 'title', title, 'parent', parent_title)
                     from live where do_unit = 'day' and do_date = today and do_time is not null order by do_time, sort_key, id limit 1),
    'titles', coalesce((select pg_catalog.jsonb_agg(title order by do_time nulls last, sort_key, id)
                          from (select id, title, do_time, sort_key from today_rows order by do_time nulls last, sort_key, id limit 2) two), '[]'::jsonb),
    'titleParents', coalesce((select pg_catalog.jsonb_agg(parent_title order by do_time nulls last, sort_key, id)
                          from (select id, parent_title, do_time, sort_key from today_rows order by do_time nulls last, sort_key, id limit 2) two), '[]'::jsonb));
$rows$;
revoke all on function flowme_private.tu_morning_rows_internal_v1(uuid, date) from public, anon, authenticated, service_role;

do $after$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_morning_rows_internal_v1(uuid,date)');
  if got is distinct from '48e3db00a94964f570523d5678f063cc' then raise exception 'AFTER_MISMATCH tu_morning_rows_internal_v1(uuid,date) expected 48e3db00a94964f570523d5678f063cc got %',got; end if;
end;
$after$;

commit;
