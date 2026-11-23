-- FlowMe TU: morning summary web push, step 1 (owner approval 2026-11-23: web push, pg_cron + Edge Function, this DB change).
-- Not applied by this change. The operator reviews, backs up and applies it, then creates the two Vault secrets below.
-- Revised after Codex QA a0011803: account erasure, one owner per endpoint, preview flag in the database, known push
-- services only, one send per subscription per Korean day, PostgREST schema reload.
--
-- Adds
--   flowme_private.tu_push_v1                  one row per browser push subscription (endpoint), owned by one account;
--                                              deleted with the account (cascade from tu_accounts_v1)
--   flowme_private.tu_push_set_v1(jsonb)       save this browser's subscription for the caller          (authenticated)
--   flowme_private.tu_push_remove_v1(text)     remove one subscription of the caller, or all (null)     (authenticated)
--   flowme_private.tu_push_state_v1(text)      is the morning switch on for the caller (this endpoint)  (authenticated)
--   flowme_private.tu_push_test_v1(date)       the caller's summary and subscriptions, for the test send (authenticated)
--   flowme_private.tu_morning_claim_v1(date)   claim today's sends: each subscription once per day      (service_role only)
--   flowme_private.tu_push_drop_v1(jsonb)      delete (owner, endpoint) pairs answered 404/410          (service_role only)
--   public.flowme_tu_* wrappers of the above, and one pg_cron job at 23:00 UTC (08:00 KST).
-- Changes
--   flowme_private.tu_account_clear_v1()       the account-erase guard also accepts tu_push_v1 (owner table and FK child);
--                                              otherwise the body is the one from 20261119164000_flowme_tu_account_erase_v1.
-- Every user function requires the preview flag (tu_accounts_v1.settings.ui_preview = 'today-v4'); the daily claim skips
-- accounts without it. Reads only tu_accounts_v1 and tu_tasks_v1. Repeats are not counted in step 1.
--
-- Vault secrets the cron job reads (create once, values never stored in the repo):
--   flowme_morning_push_url         https://<project-ref>.supabase.co/functions/v1/morning-push
--   flowme_morning_push_cron_token  the same random value as the Edge Function secret MORNING_PUSH_CRON_TOKEN

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

begin;

create table flowme_private.tu_push_v1 (
  endpoint text primary key check (length(endpoint) between 12 and 1000 and endpoint ~ '^https://(fcm\.googleapis\.com|[a-z0-9-]+\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/'),
  owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade,
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{16,30}$'),
  morning boolean not null default true,
  last_sent_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tu_push_v1_owner on flowme_private.tu_push_v1 (owner_id);
alter table flowme_private.tu_push_v1 enable row level security;
alter table flowme_private.tu_push_v1 force row level security;
-- 정책은 만들지 않는다. 읽기와 쓰기는 아래 함수로만.
revoke all on table flowme_private.tu_push_v1 from public, anon, authenticated, service_role;

-- The preview flag, read from the account row (the same value flowme_tu_open_v1 returns as settings).
create function flowme_private.tu_push_preview_internal_v1(actor uuid)
returns boolean language sql stable security definer set search_path = ''
as $preview$
  select exists (select 1 from flowme_private.tu_accounts_v1 a
                  where a.owner_id = actor and a.state = 'moved' and a.settings->>'ui_preview' = 'today-v4');
$preview$;
revoke all on function flowme_private.tu_push_preview_internal_v1(uuid) from public, anon, authenticated, service_role;

-- One account's day (supabase/functions/_shared/morning/summary.ts MorningDay). Root, open, not deleted.
-- overdue follows lib/flow/task-unit/compute/overdue.ts for tasks: a past due date, or the end of its day/week/month/year
-- before today. The text uses it only as "any or none".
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
    'overdue', (select count(*) from live where due_date < today or (do_date is not null and case do_unit
        when 'day' then do_date when 'week' then do_date + 6
        when 'month' then (pg_catalog.date_trunc('month', do_date) + interval '1 month - 1 day')::date
        when 'year' then (pg_catalog.date_trunc('year', do_date) + interval '1 year - 1 day')::date end < today)),
    'firstDue', (select title from live where due_date = today order by do_time nulls last, sort_key limit 1),
    'firstTimed', (select pg_catalog.jsonb_build_object('time', pg_catalog.to_char(do_time, 'HH24:MI'), 'title', title)
                     from live where do_unit = 'day' and do_date = today and do_time is not null order by do_time, sort_key limit 1),
    'titles', coalesce((select pg_catalog.jsonb_agg(title order by do_time nulls last, sort_key)
                          from (select title, do_time, sort_key from today_rows order by do_time nulls last, sort_key limit 2) two), '[]'::jsonb));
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
  if not flowme_private.tu_push_preview_internal_v1(actor) then
    return '{"ok":false,"reason":"not-enabled"}'::jsonb;
  end if;
  if not flowme_private.tu_keys_internal_v1(sub, array['endpoint','p256dh','auth'])
     or pg_catalog.jsonb_typeof(sub->'endpoint') <> 'string' or length(ep) not between 12 and 1000
     or ep !~ '^https://(fcm\.googleapis\.com|[a-z0-9-]+\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/'
     or coalesce(sub->>'p256dh', '') !~ '^[A-Za-z0-9_-]{80,100}$' or coalesce(sub->>'auth', '') !~ '^[A-Za-z0-9_-]{16,30}$' then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  -- A handful of browsers per account; the oldest goes when a sixth arrives.
  delete from flowme_private.tu_push_v1 p where p.owner_id = actor and p.endpoint <> ep and p.endpoint in (
    select q.endpoint from flowme_private.tu_push_v1 q where q.owner_id = actor and q.endpoint <> ep order by q.updated_at desc offset 4);
  -- One owner per endpoint: the account that saves it last owns it (another account's row on this browser is replaced).
  -- Today's "sent" mark stays when the same account saves the same endpoint again (no second send that day); it is
  -- cleared only when the endpoint changes owner. SET expressions read the row as it was before this update.
  insert into flowme_private.tu_push_v1 as p (endpoint, owner_id, p256dh, auth, morning)
  values (ep, actor, sub->>'p256dh', sub->>'auth', true)
  on conflict (endpoint) do update set owner_id = excluded.owner_id, p256dh = excluded.p256dh, auth = excluded.auth,
    morning = true, last_sent_on = case when p.owner_id = excluded.owner_id then p.last_sent_on end, updated_at = now();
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
  -- Removing is allowed without the preview flag, so a switched-off preview can still clean up.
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
  if not flowme_private.tu_push_preview_internal_v1(actor) then
    return '{"ok":false,"reason":"not-enabled"}'::jsonb;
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
  if not flowme_private.tu_push_preview_internal_v1(actor) then
    return '{"ok":false,"reason":"not-enabled"}'::jsonb;
  end if;
  if today is null or today not between (now() at time zone 'Asia/Seoul')::date - 1 and (now() at time zone 'Asia/Seoul')::date + 1 then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  return pg_catalog.jsonb_build_object('ok', true, 'row', flowme_private.tu_morning_rows_internal_v1(actor, today)
    || pg_catalog.jsonb_build_object('subs', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('endpoint', p.endpoint, 'p256dh', p.p256dh, 'auth', p.auth) order by p.created_at)
                                                      from flowme_private.tu_push_v1 p where p.owner_id = actor and p.morning), '[]'::jsonb)));
end;
$test$;
revoke all on function flowme_private.tu_push_test_v1(date) from public, anon, authenticated, service_role;
grant execute on function flowme_private.tu_push_test_v1(date) to authenticated;

-- Service role only. Marks every eligible subscription as sent for that Korean day and returns them grouped by account,
-- so a second daily call on the same day returns nothing. Accounts without the preview flag or not moved are left out.
create function flowme_private.tu_morning_claim_v1(today date)
returns jsonb language sql volatile security definer set search_path = ''
as $claim$
  with claimed as (
    update flowme_private.tu_push_v1 p set last_sent_on = today
     where p.morning and p.last_sent_on is distinct from today and flowme_private.tu_push_preview_internal_v1(p.owner_id)
    returning p.owner_id, p.endpoint, p.p256dh, p.auth, p.created_at
  ), owners as (
    select c.owner_id, pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('endpoint', c.endpoint, 'p256dh', c.p256dh, 'auth', c.auth) order by c.created_at) subs
      from claimed c group by c.owner_id
  )
  select coalesce(pg_catalog.jsonb_agg(flowme_private.tu_morning_rows_internal_v1(o.owner_id, today) || pg_catalog.jsonb_build_object('subs', o.subs)), '[]'::jsonb)
    from owners o;
$claim$;
revoke all on function flowme_private.tu_morning_claim_v1(date) from public, anon, authenticated, service_role;
grant execute on function flowme_private.tu_morning_claim_v1(date) to service_role;

-- Service role only. gone = [{"owner": uuid, "endpoint": text}, ...]: only that owner's row for that endpoint goes.
create function flowme_private.tu_push_drop_v1(gone jsonb)
returns jsonb language sql volatile security definer set search_path = ''
as $drop$
  with pairs as (
    select (g->>'owner')::uuid as owner_id, g->>'endpoint' as endpoint
      from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(gone) = 'array' then gone else '[]'::jsonb end) g
     where g->>'owner' ~ '^[0-9a-f-]{36}$' and g->>'endpoint' like 'https://%'
  ), removed as (
    delete from flowme_private.tu_push_v1 p using pairs x where p.owner_id = x.owner_id and p.endpoint = x.endpoint returning 1
  )
  select pg_catalog.jsonb_build_object('ok', true, 'dropped', (select count(*) from removed));
$drop$;
revoke all on function flowme_private.tu_push_drop_v1(jsonb) from public, anon, authenticated, service_role;
grant execute on function flowme_private.tu_push_drop_v1(jsonb) to service_role;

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
create function public.flowme_tu_morning_claim_v1(day date)
returns jsonb language sql volatile security invoker set search_path = ''
as $$ select flowme_private.tu_morning_claim_v1(day); $$;
create function public.flowme_tu_push_drop_v1(gone jsonb)
returns jsonb language sql volatile security invoker set search_path = ''
as $$ select flowme_private.tu_push_drop_v1(gone); $$;
revoke all on function public.flowme_tu_push_set_v1(jsonb), public.flowme_tu_push_remove_v1(text), public.flowme_tu_push_state_v1(text),
  public.flowme_tu_push_test_v1(date), public.flowme_tu_morning_claim_v1(date), public.flowme_tu_push_drop_v1(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.flowme_tu_push_set_v1(jsonb), public.flowme_tu_push_remove_v1(text), public.flowme_tu_push_state_v1(text),
  public.flowme_tu_push_test_v1(date) to authenticated;
grant execute on function public.flowme_tu_morning_claim_v1(date), public.flowme_tu_push_drop_v1(jsonb) to service_role;

-- Account erasure: the guard accepts the new owner table (it is deleted with the account by the FK cascade above).
-- Body from 20261119164000_flowme_tu_account_erase_v1.sql with 'tu_push_v1' added to both allow-lists.
create or replace function flowme_private.tu_account_clear_v1() returns boolean language plpgsql stable security invoker set search_path='' set row_security=off
as $clear$
declare actor uuid:=auth.uid();
begin
 if actor is null then return false;end if;
 if to_regclass('auth.refresh_tokens') is null or to_regclass('auth.identities') is null then return false;end if;
 if exists(select 1 from auth.refresh_tokens r where r.user_id::text=actor::text and not exists(
   select 1 from auth.sessions sess where sess.id=r.session_id and sess.user_id=actor)) then return false;end if;
 if exists(select 1 from pg_catalog.pg_namespace n where left(n.nspname,16)='flowme_snapshot_') then return false;end if;
 if exists(select 1 from pg_catalog.pg_constraint k join pg_catalog.pg_class t on t.oid=k.conrelid join pg_catalog.pg_namespace n on n.oid=t.relnamespace
   where k.contype='f' and k.confrelid='auth.users'::regclass and not (
      n.nspname='auth' and t.relname in ('identities','sessions','mfa_factors','one_time_tokens','webauthn_credentials','oauth_authorizations','oauth_consents') and k.confdeltype='c'
     or n.nspname='storage' and t.relname='objects' or n.nspname='public' and t.relname='flowme_alpha_accounts'
     or n.nspname='flowme_private' and t.relname in ('alpha_social_identities_v1','alpha_social_rate_v1','alpha_preservation_archives_v1','alpha_social_media_v1') or n.nspname='flowme_private' and t.relname='tu_accounts_v1' and k.conname='tu_accounts_auth_owner_stage7' and k.confdeltype='a'))
 then return false;end if;
 if exists(select 1 from pg_catalog.pg_class t join pg_catalog.pg_namespace n on n.oid=t.relnamespace
  where t.relkind in ('r','p','m') and n.nspname in ('public','flowme_private')
   and exists(select 1 from pg_catalog.pg_attribute a where a.attrelid=t.oid and not a.attisdropped and a.attnum>0 and a.attname in ('owner_id','user_id','actor_id'))
   and not ((n.nspname='public' and t.relname='flowme_alpha_accounts') or (n.nspname='flowme_private' and t.relname in
    ('alpha_operations_v1','alpha_social_identities_v1','alpha_social_media_v1','alpha_preservation_archives_v1','alpha_social_rate_v1','alpha_official_identities_v1',
     'tu_accounts_v1','tu_folders_v1','tu_tasks_v1','tu_day_records_v1','tu_ops_v1','tu_conflicts_v1','tu_repeats_v1','tu_occurrences_v1','tu_day_memos_v1',
     'tu_migrations_v1','tu_migration_ledger_v1','tu_review_items_v1','tu_flow_imports_v1','tu_flows_v1','tu_flow_versions_v1','tu_push_v1')))) then return false;end if;
 -- Unknown children without owner_id can also cascade across the application boundary.
 if exists(select 1 from pg_catalog.pg_constraint k join pg_catalog.pg_class target on target.oid=k.confrelid join pg_catalog.pg_namespace tn on tn.oid=target.relnamespace
   join pg_catalog.pg_class child on child.oid=k.conrelid join pg_catalog.pg_namespace cn on cn.oid=child.relnamespace
   where k.contype='f' and ((tn.nspname='public' and target.relname='flowme_alpha_accounts')
     or (tn.nspname='flowme_private' and (target.relname like 'tu\_%' escape '\' or target.relname in ('alpha_social_identities_v1','alpha_operations_v1','alpha_social_rate_v1','alpha_preservation_archives_v1'))))
     and not (cn.nspname='flowme_private' and child.relname in ('alpha_operations_v1','alpha_official_identities_v1','tu_folders_v1','tu_tasks_v1','tu_day_records_v1','tu_ops_v1',
      'tu_conflicts_v1','tu_repeats_v1','tu_occurrences_v1','tu_day_memos_v1','tu_migrations_v1','tu_migration_ledger_v1','tu_review_items_v1','tu_flow_imports_v1','tu_flows_v1','tu_flow_versions_v1','tu_push_v1'))) then return false;end if;
 if exists(select 1 from storage.objects o where o.owner_id=actor::text or to_jsonb(o)->>'owner'=actor::text or split_part(o.name,'/',1)=actor::text)
   or exists(select 1 from flowme_private.alpha_social_media_v1 m where m.owner_id=actor) then return false;end if;
 return true;
exception when undefined_table or undefined_column or insufficient_privilege then return false;
end;$clear$;
revoke all on function flowme_private.tu_account_clear_v1() from public,anon,authenticated,service_role;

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

notify pgrst, 'reload schema';
