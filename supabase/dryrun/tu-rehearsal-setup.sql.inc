BEGIN;
set local lock_timeout='2s';
set local statement_timeout='30s';
set local idle_in_transaction_session_timeout='5s';
-- Send the entire file in ONE simple-query string against the stage-1-only baseline.
-- Only the last JSON row is a result. A separate session must verify the operational baseline afterwards.
create temp view tu_rehearsal_fingerprint as
-- @baseline-fingerprint
create temp table tu_rehearsal_before as select f.*, (select count(*) from public.flowme_alpha_accounts) as accounts,
  'flowme_private.alpha_command_signing_keys_v1'::regclass::oid as key_oid, 'flowme_private.alpha_social_state_v1'::regclass::oid as social_oid
  from pg_temp.tu_rehearsal_fingerprint f;
do $delivery_slot$
begin
  if exists(select 1 from pg_catalog.pg_prepared_statements where name='flowme_tu_rehearsal_delivery_v2')
    or nullif(current_setting('flowme.tu_rehearsal_delivery_v2',true),'') is not null then raise exception 'rehearsal delivery slot already in use';end if;
end;
$delivery_slot$;
create temp table tu_rehearsal_expected(path text primary key,route text not null);
insert into pg_temp.tu_rehearsal_expected values
  ('legacy_source','all'),('preview_answers_migration_replay','all'),('today_read','all'),('guard_tu004','all'),
  ('device_note_decisions','all'),('ledger_review','all'),('migration_backup_restore','all'),('legacy_return','all'),
  ('current_public_edition','all'),('flow_backup_restore','all'),('flow_owner_and_anon','all'),
  ('signed_migration_rpc','signed'),('signed_publication_rpc','signed'),
  ('unsigned_migration_internal','unsigned'),('unsigned_edition_fixture','unsigned');
-- Only these session-private sequence values cross the savepoint. The outer rollback removes every sequence.
create temp sequence tu_rehearsal_complete;
create temp sequence tu_rehearsal_key_us;
create temp sequence tu_rehearsal_social_us;
create temp sequence tu_rehearsal_forced_release_us;
create temp sequence tu_rehearsal_guard_us;
savepoint before_install;
create temp table tu_fixture_owners(id uuid primary key);
create temp table tu_fixture_signing(active boolean not null,skip_reason text,synthetic_key bytea not null);
insert into pg_temp.tu_fixture_signing values(false,null,extensions.gen_random_bytes(32));
create temp table tu_fixture_checks(path text primary key references pg_temp.tu_rehearsal_expected(path));
-- Installation itself can strongly lock existing TU tables from stage 3 (foreign keys and added account columns).
-- The two legacy Alpha singleton renames and the legacy account trigger are deferred until the synthetic cases.
