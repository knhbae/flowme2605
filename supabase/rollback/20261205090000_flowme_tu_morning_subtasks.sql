-- Rollback of 20261205090000_flowme_tu_morning_subtasks: tu_morning_rows_internal_v1 back to its 20261204110000 body
-- (21445e5c7b3ab430f443de525b897cc9), which leaves every subtask out of the morning push again and drops the keys
-- firstDueParent, firstTimed.parent and titleParents (the Edge Function reads them as optional). No row depends on either
-- body: it can run at any time. Same signature, attributes and ACL. The md5 is read again before commit.
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $guard$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_morning_rows_internal_v1(uuid,date)');
  if got is distinct from '48e3db00a94964f570523d5678f063cc' and got is distinct from '21445e5c7b3ab430f443de525b897cc9' then
    raise exception 'BASE_CHANGED tu_morning_rows_internal_v1(uuid,date) expected 48e3db00a94964f570523d5678f063cc or 21445e5c7b3ab430f443de525b897cc9 got %',got;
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
