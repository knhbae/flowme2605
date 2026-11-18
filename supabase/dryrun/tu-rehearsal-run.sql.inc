-- Two top-level commands from the first hot lock attempt through release: this DO and ROLLBACK TO.
set local lock_timeout='500ms';
do $run_cases$
declare actual_route text;
begin
  if to_regclass('flowme_private.tu_rehearsal_original_key') is not null or to_regclass('flowme_private.tu_rehearsal_original_social') is not null then
    raise exception 'rehearsal relation name in use';
  end if;
  begin
    alter table flowme_private.alpha_command_signing_keys_v1 rename to tu_rehearsal_original_key;
    perform setval('pg_temp.tu_rehearsal_key_us', (extract(epoch from clock_timestamp())*1000000)::bigint);
    alter table flowme_private.alpha_social_state_v1 rename to tu_rehearsal_original_social;
    perform setval('pg_temp.tu_rehearsal_social_us', (extract(epoch from clock_timestamp())*1000000)::bigint);
    create table flowme_private.alpha_command_signing_keys_v1(id boolean primary key check(id),secret_key bytea not null);
    create table flowme_private.alpha_social_state_v1(id boolean primary key check(id),repository jsonb not null);
    revoke all on flowme_private.alpha_command_signing_keys_v1,flowme_private.alpha_social_state_v1 from public,anon,authenticated,service_role;
    insert into flowme_private.alpha_command_signing_keys_v1 select true,m.synthetic_key from pg_temp.tu_fixture_signing m;
    insert into flowme_private.alpha_social_state_v1 values(true,'{"flows":[],"versions":[]}');
    update pg_temp.tu_fixture_signing set active=true;
  exception when insufficient_privilege or lock_not_available then
    -- The failed subtransaction has already released any singleton lock it acquired.
    perform setval('pg_temp.tu_rehearsal_forced_release_us',(extract(epoch from clock_timestamp())*1000000)::bigint);
    update pg_temp.tu_fixture_signing set skip_reason=sqlstate;
  end;
-- @late-legacy-guard
  perform setval('pg_temp.tu_rehearsal_guard_us',(extract(epoch from clock_timestamp())*1000000)::bigint);
  perform pg_temp.run_migration_fixture();
  perform pg_temp.run_flow_fixture();
  set constraints all immediate;
  select case when active then 'signed' else 'unsigned' end into strict actual_route from pg_temp.tu_fixture_signing;
  if exists(select 1 from pg_temp.tu_rehearsal_expected r left join pg_temp.tu_fixture_checks c using(path)
    where (r.route in ('all',actual_route)) is distinct from (c.path is not null)) then raise exception 'incomplete or inconsistent fixture results';end if;
  -- These codes are set only after every applicable, unique marker and all constraints have been checked.
  perform setval('pg_temp.tu_rehearsal_complete',(select case when active then 1 when skip_reason='55P03' then 2 when skip_reason='42501' then 3 end
    from pg_temp.tu_fixture_signing));
end;
$run_cases$;
rollback to savepoint before_install;
do $verify$
declare released_us bigint:=(extract(epoch from clock_timestamp())*1000000)::bigint;
  original record;after_savepoint record;route_code bigint;actual_route text;checks jsonb;result jsonb;
  singleton_end_us bigint;key_us bigint;social_us bigint;guard_us bigint;
begin
  select last_value into strict route_code from pg_temp.tu_rehearsal_complete where is_called;
  if route_code not in (1,2,3) then raise exception 'invalid rehearsal route';end if;
  actual_route:=case when route_code=1 then 'signed' else 'unsigned' end;
  select * into strict original from pg_temp.tu_rehearsal_before;
  select * into strict after_savepoint from pg_temp.tu_rehearsal_fingerprint;
  if after_savepoint.fingerprint is distinct from original.fingerprint or after_savepoint.objects is distinct from original.objects
    or (select count(*) from public.flowme_alpha_accounts) is distinct from original.accounts then raise exception 'same-transaction baseline mismatch';end if;
  if 'flowme_private.alpha_command_signing_keys_v1'::regclass::oid is distinct from original.key_oid or
    'flowme_private.alpha_social_state_v1'::regclass::oid is distinct from original.social_oid then raise exception 'singleton identity changed';end if;
  select jsonb_object_agg(path,case when route in ('all',actual_route) then 'passed' else 'skipped' end) into checks from pg_temp.tu_rehearsal_expected;
  select last_value into key_us from pg_temp.tu_rehearsal_key_us where is_called;
  select last_value into social_us from pg_temp.tu_rehearsal_social_us where is_called;
  select last_value into strict guard_us from pg_temp.tu_rehearsal_guard_us where is_called;
  select last_value into singleton_end_us from pg_temp.tu_rehearsal_forced_release_us where is_called;
  singleton_end_us:=coalesce(singleton_end_us,released_us);
  result:=jsonb_build_object('format','flowme-tu-rehearsal/2','signed_ran',actual_route='signed',
    'signing_skip_sqlstate',case route_code when 2 then '55P03' when 3 then '42501' end,'checks',checks,
    'same_transaction_check',jsonb_build_object('objects',original.objects,'fingerprint',original.fingerprint,'accounts',original.accounts),
    'post_run_check','new_session_required','approx_hold_ms',jsonb_build_object(
      'signing_key',(singleton_end_us-key_us)/1000.0,'social_state',(singleton_end_us-social_us)/1000.0,'legacy_guard',(released_us-guard_us)/1000.0));
  -- Only validated non-secret result fields cross the OUTER rollback in a session-local prepared statement.
  execute format('prepare flowme_tu_rehearsal_delivery_v2 as select pg_catalog.set_config(''flowme.tu_rehearsal_delivery_v2'',%L,true) is not null as loaded',result::text);
end;
$verify$;
ROLLBACK;
-- In one simple query the final commands share a NEW implicit transaction. The prepared statement is removed,
-- and the transaction-local result setting expires when the SELECT completes. Splitting commands cannot yield valid JSON.
execute flowme_tu_rehearsal_delivery_v2;
deallocate flowme_tu_rehearsal_delivery_v2;
select pg_catalog.current_setting('flowme.tu_rehearsal_delivery_v2')::jsonb as rehearsal_result;
