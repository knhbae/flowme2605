-- FlowMe TU: a brand-new account starts in the new structure (11/23: the old screen is closed, so new sign-ups must not
-- pass through it). Not applied by this change; the operator reviews, dry-runs and applies it.
--
-- Adds
--   flowme_private.tu_start_v1()  for the signed-in caller only. When the account has neither a new-structure row nor an
--                                 old-screen row, it creates the new-structure row (state 'moved', empty) and answers
--                                 exactly like flowme_tu_open_v1. Otherwise it changes nothing:
--                                   already in the new structure -> the same answer as open
--                                   has an old-screen account    -> {"ok":false,"reason":"has-legacy"} (moving stays its path)
--                                   anonymous or ended session   -> {"ok":false,"reason":"unauthenticated"}
--   public.flowme_tu_start_v1()   invoker wrapper, authenticated only.
-- The row matches what scripts/alpha/tu-enable-account.sql makes for one account (epoch from the transaction id, no
-- migration, no return window), with settings {"tu_start":"new-v1"} as its marker. No ui_preview flag is set: which
-- screen a new account sees stays the app's decision.

begin;
set local lock_timeout='2s';

create function flowme_private.tu_start_v1() returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=off
as $start$
declare actor uuid:=auth.uid(); anonymous boolean;
begin
  if actor is null or flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
  select u.is_anonymous into anonymous from auth.users u where u.id=actor;
  if anonymous is distinct from false then return '{"ok":false,"reason":"unauthenticated"}';end if;
  if not exists(select 1 from flowme_private.tu_accounts_v1 a where a.owner_id=actor) then
    -- One decision per account at a time (two tabs, or a start racing a move), made on committed rows.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('flowme-tu-start:'||actor::text,0));
    if exists(select 1 from public.flowme_alpha_accounts l where l.owner_id=actor) then return '{"ok":false,"reason":"has-legacy"}';end if;
    insert into flowme_private.tu_accounts_v1(owner_id,state,epoch,migration_id,settings)
      values(actor,'moved',pg_catalog.pg_current_xact_id()::text::integer,null,'{"tu_start":"new-v1"}'::jsonb)
      on conflict(owner_id) do nothing;
  end if;
  return flowme_private.tu_open_v1();
end;
$start$;
revoke all on function flowme_private.tu_start_v1() from public,anon,authenticated,service_role;
grant execute on function flowme_private.tu_start_v1() to authenticated;

create function public.flowme_tu_start_v1() returns jsonb
language sql volatile security invoker set search_path=''
as $sql$ select flowme_private.tu_start_v1(); $sql$;
revoke all on function public.flowme_tu_start_v1() from public,anon,authenticated,service_role;
grant execute on function public.flowme_tu_start_v1() to authenticated;

commit;

notify pgrst, 'reload schema';
