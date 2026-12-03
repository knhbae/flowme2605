-- 20261204110000 (Codex int-v14 r6 FIX 1): the morning push's overdue count missed every task whose own_values is SQL
-- NULL (the column is nullable and a plain task.put leaves it out). In 20261204100000 `not (own_values ? 'milestone')` is
-- NULL for such a row, so WHERE dropped it even with its due date or day long past. Now
-- `not (coalesce(own_values, '{}'::jsonb) ? 'milestone')`: no own_values is not an 이정표, as the app reads it
-- (model/task-base.ts isMilestone(null) = false, compute/overdue.ts). Only tu_morning_rows_internal_v1 changes, and only that
-- expression: the rest of the body, the signature, language sql stable security definer, search_path '', the JSON keys and
-- the ACL are 20261204100000's. No table, row or grant change.
--   base    89b07f59c3fdc28af52d04d4b3409d66  (20261204100000_flowme_tu_batch_v14.sql, applied 12/3)
--   applied 21445e5c7b3ab430f443de525b897cc9
-- The other new SQL of 20261204100000 was read for the same NULL pattern and has none: the validators look at a key only
-- when it is present (jsonb_each), tu_apply_v1 reads own_values ?| inside exists(...) (a NULL row is not linked, as meant),
-- and the Flow projection tests jsonb_typeof before every new key. The rollback of 20261204100000 tests own_values inside
-- exists(...) as well.
-- Read-only check before and after: supabase/operator/20261204110000_flowme_tu_morning_null_fix_verify.sql
-- (PASS_BASE before, PASS_APPLIED after). Rollback: supabase/rollback/20261204110000_flowme_tu_morning_null_fix.sql.
-- The guard takes the base or the applied body (running it twice is a no-op); the md5 is read again before commit.
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $guard$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_morning_rows_internal_v1(uuid,date)');
  if got is distinct from '89b07f59c3fdc28af52d04d4b3409d66' and got is distinct from '21445e5c7b3ab430f443de525b897cc9' then
    raise exception 'BASE_CHANGED tu_morning_rows_internal_v1(uuid,date) expected 89b07f59c3fdc28af52d04d4b3409d66 or 21445e5c7b3ab430f443de525b897cc9 got %',got;
  end if;
end;
$guard$;

create or replace function flowme_private.tu_morning_rows_internal_v1(actor uuid, today date)
returns jsonb language sql stable security definer set search_path = ''
as $rows$
  with live as (
    select t.id, t.title, t.do_unit, t.do_date, t.do_time, t.due_date, t.sort_key, t.own_values
      from flowme_private.tu_tasks_v1 t
     where t.owner_id = actor and t.deleted_at is null and t.parent_id is null and t.status = 'open'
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
    'firstDue', (select title from live where due_date = today order by do_time nulls last, sort_key limit 1),
    'firstTimed', (select pg_catalog.jsonb_build_object('time', pg_catalog.to_char(do_time, 'HH24:MI'), 'title', title)
                     from live where do_unit = 'day' and do_date = today and do_time is not null order by do_time, sort_key limit 1),
    'titles', coalesce((select pg_catalog.jsonb_agg(title order by do_time nulls last, sort_key)
                          from (select title, do_time, sort_key from today_rows order by do_time nulls last, sort_key limit 2) two), '[]'::jsonb));
$rows$;
revoke all on function flowme_private.tu_morning_rows_internal_v1(uuid, date) from public, anon, authenticated, service_role;

do $after$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_morning_rows_internal_v1(uuid,date)');
  if got is distinct from '21445e5c7b3ab430f443de525b897cc9' then raise exception 'AFTER_MISMATCH tu_morning_rows_internal_v1(uuid,date) expected 21445e5c7b3ab430f443de525b897cc9 got %',got; end if;
end;
$after$;

commit;
