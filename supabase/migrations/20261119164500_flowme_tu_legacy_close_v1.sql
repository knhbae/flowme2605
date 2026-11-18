-- Installing this file leaves the legacy writer open. Activation is a separate,
-- administrator-only call against one explicitly pinned, completed migration.
begin;
set local lock_timeout='2s';

create table flowme_private.tu_legacy_close_control_v1 (
  singleton boolean primary key check(singleton),
  reference_hash text,
  moved_at timestamptz,
  return_until timestamptz,
  approved_at timestamptz,
  check ((reference_hash is null and moved_at is null and return_until is null and approved_at is null)
     or (reference_hash is not null and reference_hash ~ '^[0-9a-f]{64}$' and moved_at is not null and return_until is not null
       and approved_at is not null and return_until >= moved_at + interval '336 hours' and approved_at >= return_until))
);
insert into flowme_private.tu_legacy_close_control_v1(singleton) values(true);
alter table flowme_private.tu_legacy_close_control_v1 enable row level security;
alter table flowme_private.tu_legacy_close_control_v1 force row level security;
revoke all on table flowme_private.tu_legacy_close_control_v1 from public,anon,authenticated,service_role;

create function flowme_private.approve_tu_legacy_close_v1(reference_owner uuid, reference_migration text, expected_until timestamptz)
returns void language plpgsql volatile security invoker set search_path='' set row_security=off set lock_timeout='2s'
as $approve$
declare head flowme_private.tu_accounts_v1%rowtype;frame flowme_private.tu_migrations_v1%rowtype;
  control flowme_private.tu_legacy_close_control_v1%rowtype;fingerprint text;approved timestamptz;
begin
  if reference_owner is null or nullif(reference_migration,'') is null or not coalesce(isfinite(expected_until),false) then raise exception 'pin-required';end if;
  -- After in-flight moves finish, read the current windows and prevent new moves until approval commits.
  if current_setting('transaction_isolation')<>'read committed' then raise exception 'read-committed-required';end if;
  lock table flowme_private.tu_accounts_v1 in exclusive mode;
  select * into strict control from flowme_private.tu_legacy_close_control_v1 where singleton for update;
  fingerprint:=flowme_private.tu_migration_hash_v1(reference_owner::text||E'\n'||reference_migration||E'\n'||extract(epoch from expected_until)::text);
  if control.approved_at is not null then
    if control.reference_hash=fingerprint and control.return_until=expected_until then return;end if;
    raise exception 'already-pinned';
  end if;
  select * into strict head from flowme_private.tu_accounts_v1 where owner_id=reference_owner for share;
  select * into strict frame from flowme_private.tu_migrations_v1 where owner_id=reference_owner and id=reference_migration for share;
  approved:=clock_timestamp();
  if head.state is distinct from 'moved' or head.migration_id is distinct from reference_migration or frame.status is distinct from 'committed'
    or frame.returned_at is not null or head.moved_at is distinct from frame.committed_at or not coalesce(isfinite(head.moved_at),false)
    or head.return_until is distinct from expected_until or expected_until < head.moved_at+interval '336 hours' or approved < expected_until then
    raise exception using errcode='TU004',message='reference-return-window-not-complete';
  end if;
  if exists(select 1 from flowme_private.tu_accounts_v1 a where a.state='moved' and a.return_until>approved) then
    raise exception using errcode='TU004',message='another-return-window-open';
  end if;
  update flowme_private.tu_legacy_close_control_v1 set reference_hash=fingerprint,moved_at=head.moved_at,
    return_until=head.return_until,approved_at=approved where singleton;
  if public.flowme_tu_legacy_closed_v1() is not true then raise exception 'installed-guard-not-active';end if;
end;
$approve$;
revoke all on function flowme_private.approve_tu_legacy_close_v1(uuid,text,timestamptz) from public,anon,authenticated,service_role;

-- This is the same global bit for every viewer. No identity, date or source is returned.
create function public.flowme_tu_legacy_closed_v1() returns boolean
language plpgsql stable security definer set search_path='' set row_security=off as $status$
declare result boolean;
begin
  select approved_at is not null and exists(select 1 from pg_catalog.pg_trigger t
    where t.tgrelid='public.flowme_alpha_accounts'::regclass and t.tgname='flowme_tu_legacy_close_v1'
      and t.tgfoid='flowme_private.tu_legacy_close_guard_v1()'::regprocedure and t.tgenabled in ('O','A') and not t.tgisinternal
      and t.tgtype=23 and t.tgqual is null and t.tgnargs=0 and cardinality(t.tgattr::smallint[])=2
      and (select count(*) from pg_catalog.pg_attribute a where a.attrelid=t.tgrelid and a.attnum=any(t.tgattr)
        and a.attname in ('account','owner_id') and not a.attisdropped)=2) into strict result
    from flowme_private.tu_legacy_close_control_v1 where singleton;
  return result;
end;
$status$;
revoke all on function public.flowme_tu_legacy_closed_v1() from public,anon,authenticated,service_role;
grant execute on function public.flowme_tu_legacy_closed_v1() to anon,authenticated;

-- A writer holds the same control row through its transaction. Closing waits for
-- previous writes; subsequent direct RPCs and old tabs encounter the same gate.
-- Account deletion remains independent. A no-op update can still replay a receipt.
create function flowme_private.tu_legacy_close_guard_v1() returns trigger
language plpgsql volatile security definer set search_path='' set row_security=off as $guard$
declare closed boolean;
begin
  if tg_op='UPDATE' then
    if new.account is not distinct from old.account and new.owner_id is not distinct from old.owner_id then return new;end if;
  end if;
  select approved_at is not null into strict closed from flowme_private.tu_legacy_close_control_v1 where singleton for share;
  if closed then raise exception using errcode='TU004',message='legacy-writing-closed';end if;
  return new;
exception when insufficient_privilege or no_data_found then raise exception using errcode='TU005',message='legacy-close-unavailable';
end;
$guard$;
revoke all on function flowme_private.tu_legacy_close_guard_v1() from public,anon,authenticated,service_role;

-- A read never calls the existing "open" function, which can create an empty legacy account.
create function public.flowme_tu_legacy_original_v1() returns text
language plpgsql stable security definer set search_path='' set row_security=off as $original$
declare actor uuid:=auth.uid();body text;
begin
  if actor is null or flowme_private.live_session_v1() is not true then raise insufficient_privilege;end if;
  if public.flowme_tu_legacy_closed_v1() is not true then raise exception using errcode='TU004',message='not-closed';end if;
  select a.account::text into body from public.flowme_alpha_accounts a where a.owner_id=actor;
  return body;
end;
$original$;
revoke all on function public.flowme_tu_legacy_original_v1() from public,anon,authenticated,service_role;
grant execute on function public.flowme_tu_legacy_original_v1() to authenticated;
commit;
