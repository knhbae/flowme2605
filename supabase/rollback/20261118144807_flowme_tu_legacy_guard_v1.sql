-- Remove only after any stage 4 accounts remaining in the new screen have been reconciled.
begin;
set local lock_timeout='2s';
set local row_security=off;
lock table public.flowme_alpha_accounts in access exclusive mode;
do $guard$
begin
  if pg_catalog.row_security_active('flowme_private.tu_accounts_v1'::regclass) then raise exception 'Cannot verify every protected account';end if;
  if exists(select 1 from flowme_private.tu_accounts_v1 a where a.state='moved')
    then raise exception 'Return stage 4 accounts before removing the legacy guard';end if;
end;
$guard$;
drop trigger flowme_tu_legacy_guard_v1 on public.flowme_alpha_accounts;
drop function flowme_private.tu_legacy_guard_v1();
commit;
