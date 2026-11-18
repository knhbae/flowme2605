-- Remove only after any stage 4 accounts remaining in the new screen have been reconciled.
begin;
lock table public.flowme_alpha_accounts in access exclusive mode;
do $guard$
begin
  if exists(select 1 from flowme_private.tu_accounts_v1 a join flowme_private.tu_migrations_v1 m on m.owner_id=a.owner_id and m.id=a.migration_id where a.state='moved')
    then raise exception 'Return stage 4 accounts before removing the legacy guard';end if;
end;
$guard$;
drop trigger flowme_tu_legacy_guard_v1 on public.flowme_alpha_accounts;
drop function flowme_private.tu_legacy_guard_v1();
commit;
