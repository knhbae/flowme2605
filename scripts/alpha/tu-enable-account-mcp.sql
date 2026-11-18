-- NOT RUN. 총괄이 확인한 계정 UUID 한 곳을 채웁니다. 반환된 epoch를 보관하세요.
begin;
set local search_path = '';

insert into flowme_private.tu_accounts_v1 (owner_id, state, epoch, migration_id, settings)
values ('PASTE_OWNER_UUID'::uuid, 'moved', pg_catalog.pg_current_xact_id()::text::integer, null,
        '{"tu_step1_enrollment":"manual-20261118"}'::jsonb)
returning epoch as tu_registered_epoch;

commit;
