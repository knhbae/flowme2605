-- After loading the stage 4 guard. The only existing table updates use a fresh synthetic owner.
-- The restricted-role copy is a temporary trigger function and has no authority over the actual guard.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
set local row_security=off;

do $guard_check$
declare actor uuid:=gen_random_uuid();original jsonb;working jsonb;definition text;temporary_definition text;
begin
  if not exists(select 1 from pg_catalog.pg_trigger tg
    where tg.tgrelid='public.flowme_alpha_accounts'::regclass and tg.tgfoid='flowme_private.tu_legacy_guard_v1()'::regprocedure
      and tg.tgname='flowme_tu_legacy_guard_v1' and not tg.tgisinternal and tg.tgenabled in ('O','A')) then raise exception 'enabled legacy guard required';end if;
  insert into auth.users(id) values(actor);
  original:=flowme_private.empty_account_v1(actor);
  insert into public.flowme_alpha_accounts(owner_id,account) values(actor,original);
  working:=original||'{"revision":1}'::jsonb;
  update public.flowme_alpha_accounts a set account=working where a.owner_id=actor;
  insert into flowme_private.tu_accounts_v1(owner_id,state) values(actor,'moved');
  update public.flowme_alpha_accounts a set account=a.account where a.owner_id=actor;
  begin
    update public.flowme_alpha_accounts a set account=original where a.owner_id=actor;
    raise exception 'moved account accepted legacy write';
  exception when sqlstate 'TU004' then if sqlerrm<>'legacy-write-blocked' then raise;end if;end;
  if working is distinct from (select a.account from public.flowme_alpha_accounts a where a.owner_id=actor) then raise exception 'blocked write changed original';end if;
  update flowme_private.tu_accounts_v1 a set state='returned' where a.owner_id=actor;
  update public.flowme_alpha_accounts a set account=original where a.owner_id=actor;
  if original is distinct from (select a.account from public.flowme_alpha_accounts a where a.owner_id=actor) then raise exception 'returned account could not write';end if;

  create temp table tu_guard_source(owner_id uuid primary key,account jsonb not null);
  insert into pg_temp.tu_guard_source values(actor,working);
  definition:=pg_catalog.pg_get_functiondef('flowme_private.tu_legacy_guard_v1()'::regprocedure);
  temporary_definition:=regexp_replace(definition,'^CREATE OR REPLACE FUNCTION flowme_private\.tu_legacy_guard_v1\(\)','CREATE FUNCTION pg_temp.tu_guard_restricted()');
  if temporary_definition=definition then raise exception 'could not copy exact deployed guard into temporary schema';end if;
  execute temporary_definition;
  create trigger check_restricted before update of account on pg_temp.tu_guard_source for each row execute function pg_temp.tu_guard_restricted();
  alter function pg_temp.tu_guard_restricted() owner to authenticated;
  begin
    update pg_temp.tu_guard_source s set account=original where s.owner_id=actor;
    raise exception 'an invisible TU state passed as a missing account';
  exception when sqlstate 'TU005' then if sqlerrm<>'legacy-guard-unavailable' then raise;end if;end;
  if working is distinct from (select s.account from pg_temp.tu_guard_source s where s.owner_id=actor) then raise exception 'invisible state permitted a write';end if;
end;
$guard_check$;
rollback;
