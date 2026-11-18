-- Apply after the stage 4 migration RPC and before enabling the migration screen.
begin;
set local lock_timeout='2s';
-- CREATE FUNCTION below makes the installing role its definer. Exercise the exact
-- locked read without touching any account before attaching a trigger to legacy writes.
do $preflight$
begin
  if pg_catalog.row_security_active('flowme_private.tu_accounts_v1'::regclass) then
    raise exception 'Legacy guard owner must be able to bypass RLS on tu_accounts_v1';
  end if;
  perform 1 from flowme_private.tu_accounts_v1 a where a.owner_id is null and a.state='moved' limit 0 for share;
end;
$preflight$;
create function flowme_private.tu_legacy_guard_v1()
returns trigger language plpgsql volatile security definer set search_path='' set row_security=off
as $guard$
begin
  if new.account is distinct from old.account then
    -- A forced RLS policy can hide all rows from a function owner without BYPASSRLS.
    if pg_catalog.row_security_active('flowme_private.tu_accounts_v1'::regclass) then
      raise exception using errcode='TU005',message='legacy-guard-unavailable';
    end if;
    perform 1 from flowme_private.tu_accounts_v1 a where a.owner_id=old.owner_id and a.state='moved' for share;
    if found then raise exception using errcode='TU004',message='legacy-write-blocked';end if;
  end if;
  return new;
exception when insufficient_privilege then raise exception using errcode='TU005',message='legacy-guard-unavailable';
end;
$guard$;
revoke all on function flowme_private.tu_legacy_guard_v1() from public, anon, authenticated, service_role;
create trigger flowme_tu_legacy_guard_v1 before update of account on public.flowme_alpha_accounts
  for each row execute function flowme_private.tu_legacy_guard_v1();
commit;
