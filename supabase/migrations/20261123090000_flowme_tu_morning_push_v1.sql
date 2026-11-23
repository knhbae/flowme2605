-- FlowMe TU: morning summary web push, step 1 (owner approval 2026-11-23: web push, pg_cron + Edge Function, this DB change).
-- Not applied by this change. The operator reviews, backs up and applies it, then creates the two Vault secrets below.
--
-- Adds
--   flowme_private.tu_push_v1                    one row per (account, browser push subscription); the morning switch
--   flowme_private.tu_push_set_v1(jsonb)         save this browser's subscription for the caller        (authenticated)
--   flowme_private.tu_push_remove_v1(text)       remove one subscription of the caller, or all (null)   (authenticated)
--   flowme_private.tu_push_state_v1()            does the caller have a subscription                    (authenticated)
--   flowme_private.tu_push_test_v1(date)         the caller's summary and subscriptions, for "지금 시험 보내기" (authenticated)
--   flowme_private.tu_morning_v1(date)           every subscribed account's summary for the 08:00 send   (service_role only)
--   flowme_private.tu_push_drop_v1(text[])       delete subscriptions the push service answered 404/410  (service_role only)
--   public.flowme_tu_* wrappers of the above, and one pg_cron job at 23:00 UTC (08:00 KST).
-- Reads only existing TU tables (tu_accounts_v1, tu_tasks_v1). Repeats are not counted in step 1.
--
-- Vault secrets the cron job reads (create once, values never stored in the repo):
--   flowme_morning_push_url         https://<project-ref>.supabase.co/functions/v1/morning-push
--   flowme_morning_push_cron_token  the same random value as the Edge Function secret MORNING_PUSH_CRON_TOKEN

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

begin;

create table flowme_private.tu_push_v1 (
  owner_id uuid not null,
  endpoint text not null check (length(endpoint) between 12 and 1000 and endpoint like 'https://%'),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{16,30}$'),
  morning boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, endpoint)
);
create index tu_push_v1_morning on flowme_private.tu_push_v1 (owner_id) where morning;
alter table flowme_private.tu_push_v1 enable row level security;
alter table flowme_private.tu_push_v1 force row level security;
-- 정책은 만들지 않는다. 읽기와 쓰기는 아래 함수로만.
revoke all on table flowme_private.tu_push_v1 from public, anon, authenticated, service_role;

-- One account's day for the summary (supabase/functions/_shared/morning/summary.ts MorningDay). Root, open, not deleted.
create function flowme_private.tu_morning_rows_internal_v1(actor uuid, today date)
returns jsonb language sql stable security definer set search_path = ''
as $rows$
  with live as (
    select t.id, t.title, t.do_unit, t.do_date, t.do_time, t.due_date, t.sort_key
      from flowme_private.tu_tasks_v1 t
     where t.owner_id = actor and t.deleted_at is null and t.parent_id is null and t.status = 'open'
  ), today_rows as (
    select * from live where (do_unit = 'day' and do_date = today) or due_date = today
  )
  select pg_catalog.jsonb_build_object(
    'owner', actor,
    'total', (select count(*) from today_rows),
    'due', (select count(*) from live where due_date = today),
    'overdue', (select count(*) from live where do_unit = 'day' and do_date < today),
    'firstDue', (select title from live where due_date = today order by do_time nulls last, sort_key limit 1),
    'firstTimed', (select pg_catalog.jsonb_build_object('time', pg_catalog.to_char(do_time, 'HH24:MI'), 'title', title)
                     from live where do_unit = 'day' and do_date = today and do_time is not null order by do_time, sort_key limit 1),
    'titles', coalesce((select pg_catalog.jsonb_agg(title order by do_time nulls last, sort_key)
                          from (select title, do_time, sort_key from today_rows order by do_time nulls last, sort_key limit 2) two), '[]'::jsonb),
    'subs', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('endpoint', p.endpoint, 'p256dh', p.p256dh, 'auth', p.auth) order by p.created_at)
                        from flowme_private.tu_push_v1 p where p.owner_id = actor and p.morning), '[]'::jsonb));
$rows$;
revoke all on function flowme_private.tu_morning_rows_internal_v1(uuid, date) from public, anon, authenticated, service_role;

create function flowme_private.tu_push_set_v1(sub jsonb)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $set$
declare
  actor uuid := auth.uid();
  ep text := sub->>'endpoint';
begin
  if actor is null or flowme_private.live_session_v1() is not true then
    return '{"ok":false,"reason":"unauthenticated"}'::jsonb;
  end if;
  if not flowme_private.tu_keys_internal_v1(sub, array['endpoint','p256dh','auth'])
     or pg_catalog.jsonb_typeof(sub->'endpoint') <> 'string' or ep !~ '^https://[^\s]{6,990}$'
     or coalesce(sub->>'p256dh', '') !~ '^[A-Za-z0-9_-]{80,100}$' or coalesce(sub->>'auth', '') !~ '^[A-Za-z0-9_-]{16,30}$' then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  if not exists (select 1 from flowme_private.tu_accounts_v1 a where a.owner_id = actor and a.state = 'moved') then
    return '{"ok":false,"reason":"not-moved"}'::jsonb;
  end if;
  -- A handful of browsers per account; the oldest goes when a sixth arrives.
  delete from flowme_private.tu_push_v1 p where p.owner_id = actor and p.endpoint <> ep and p.endpoint in (
    select q.endpoint from flowme_private.tu_push_v1 q where q.owner_id = actor and q.endpoint <> ep order by q.updated_at desc offset 4);
  insert into flowme_private.tu_push_v1 (owner_id, endpoint, p256dh, auth, morning)
  values (actor, ep, sub->>'p256dh', sub->>'auth', true)
  on conflict (owner_id, endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, morning = true, updated_at = now();
  return '{"ok":true,"value":{"on":true}}'::jsonb;
end;
$set$;
revoke all on function flowme_private.tu_push_set_v1(jsonb) from public, anon, authenticated, service_role;
grant execute on function flowme_private.tu_push_set_v1(jsonb) to authenticated;

create function flowme_private.tu_push_remove_v1(target text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $remove$
declare actor uuid := auth.uid();
begin
  if actor is null or flowme_private.live_session_v1() is not true then
    return '{"ok":false,"reason":"unauthenticated"}'::jsonb;
  end if;
  delete from flowme_private.tu_push_v1 p where p.owner_id = actor and (target is null or p.endpoint = target);
  return pg_catalog.jsonb_build_object('ok', true, 'value', pg_catalog.jsonb_build_object('on',
    exists (select 1 from flowme_private.tu_push_v1 p where p.owner_id = actor and p.morning)));
end;
$remove$;
revoke all on function flowme_private.tu_push_remove_v1(text) from public, anon, authenticated, service_role;
grant execute on function flowme_private.tu_push_remove_v1(text) to authenticated;

create function flowme_private.tu_push_state_v1(target text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $state$
declare actor uuid := auth.uid();
begin
  if actor is null or flowme_private.live_session_v1() is not true then
    return '{"ok":false,"reason":"unauthenticated"}'::jsonb;
  end if;
  return pg_catalog.jsonb_build_object('ok', true, 'value', pg_catalog.jsonb_build_object(
    'on', exists (select 1 from flowme_private.tu_push_v1 p where p.owner_id = actor and p.morning and (target is null or p.endpoint = target)),
    'devices', (select count(*) from flowme_private.tu_push_v1 p where p.owner_id = actor and p.morning)));
end;
$state$;
revoke all on function flowme_private.tu_push_state_v1(text) from public, anon, authenticated, service_role;
grant execute on function flowme_private.tu_push_state_v1(text) to authenticated;

create function flowme_private.tu_push_test_v1(today date)
returns jsonb language plpgsql stable security definer set search_path = ''
as $test$
declare actor uuid := auth.uid();
begin
  if actor is null or flowme_private.live_session_v1() is not true then
    return '{"ok":false,"reason":"unauthenticated"}'::jsonb;
  end if;
  if today is null or today not between (now() at time zone 'Asia/Seoul')::date - 1 and (now() at time zone 'Asia/Seoul')::date + 1 then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  return pg_catalog.jsonb_build_object('ok', true, 'row', flowme_private.tu_morning_rows_internal_v1(actor, today));
end;
$test$;
revoke all on function flowme_private.tu_push_test_v1(date) from public, anon, authenticated, service_role;
grant execute on function flowme_private.tu_push_test_v1(date) to authenticated;

-- Service role only: every account with the morning switch on, in the moved state.
create function flowme_private.tu_morning_v1(today date)
returns jsonb language sql stable security definer set search_path = ''
as $morning$
  select coalesce(pg_catalog.jsonb_agg(flowme_private.tu_morning_rows_internal_v1(a.owner_id, today)), '[]'::jsonb)
    from flowme_private.tu_accounts_v1 a
   where a.state = 'moved' and exists (select 1 from flowme_private.tu_push_v1 p where p.owner_id = a.owner_id and p.morning);
$morning$;
revoke all on function flowme_private.tu_morning_v1(date) from public, anon, authenticated, service_role;
grant execute on function flowme_private.tu_morning_v1(date) to service_role;

create function flowme_private.tu_push_drop_v1(endpoints text[])
returns jsonb language sql volatile security definer set search_path = ''
as $drop$
  with gone as (delete from flowme_private.tu_push_v1 p where p.endpoint = any (endpoints) returning 1)
  select pg_catalog.jsonb_build_object('ok', true, 'dropped', (select count(*) from gone));
$drop$;
revoke all on function flowme_private.tu_push_drop_v1(text[]) from public, anon, authenticated, service_role;
grant execute on function flowme_private.tu_push_drop_v1(text[]) to service_role;

create function public.flowme_tu_push_set_v1(sub jsonb)
returns jsonb language sql volatile security invoker set search_path = ''
as $$ select flowme_private.tu_push_set_v1(sub); $$;
create function public.flowme_tu_push_remove_v1(target text)
returns jsonb language sql volatile security invoker set search_path = ''
as $$ select flowme_private.tu_push_remove_v1(target); $$;
create function public.flowme_tu_push_state_v1(target text)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select flowme_private.tu_push_state_v1(target); $$;
create function public.flowme_tu_push_test_v1(day date)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select flowme_private.tu_push_test_v1(day); $$;
create function public.flowme_tu_morning_v1(day date)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select flowme_private.tu_morning_v1(day); $$;
create function public.flowme_tu_push_drop_v1(endpoints text[])
returns jsonb language sql volatile security invoker set search_path = ''
as $$ select flowme_private.tu_push_drop_v1(endpoints); $$;
revoke all on function public.flowme_tu_push_set_v1(jsonb), public.flowme_tu_push_remove_v1(text), public.flowme_tu_push_state_v1(text),
  public.flowme_tu_push_test_v1(date), public.flowme_tu_morning_v1(date), public.flowme_tu_push_drop_v1(text[]) from public, anon, authenticated, service_role;
grant execute on function public.flowme_tu_push_set_v1(jsonb), public.flowme_tu_push_remove_v1(text), public.flowme_tu_push_state_v1(text),
  public.flowme_tu_push_test_v1(date) to authenticated;
grant execute on function public.flowme_tu_morning_v1(date), public.flowme_tu_push_drop_v1(text[]) to service_role;

-- 08:00 KST every day. The URL and token come from Vault at run time.
select cron.schedule('flowme-morning-push', '0 23 * * *', $cron$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'flowme_morning_push_url'),
    headers := pg_catalog.jsonb_build_object('Content-Type', 'application/json', 'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'flowme_morning_push_cron_token')),
    body := '{"mode":"daily"}'::jsonb,
    timeout_milliseconds := 60000);
$cron$);

commit;
