-- NOT RUN. 총괄이 지정한 한 계정에 새 쓰기 화면을 켭니다.
-- psql에서 tu_owner에 대상 계정의 UUID를 지정합니다. 끝에 표시되는 epoch를 보관하세요.
\set ON_ERROR_STOP on
begin;
set local search_path = '';

-- 같은 클러스터에서 다시 켜도 이전 작업이 새 등록에 적용되지 않도록 등록마다 다른 번호를 씁니다.
-- 전체 트랜잭션 번호가 int 범위를 넘으면 캐스팅에서 중단합니다. 번호를 잘라 돌려 쓰지 않습니다.
insert into flowme_private.tu_accounts_v1 (owner_id, state, epoch, migration_id, settings)
values (:'tu_owner'::uuid, 'moved', pg_catalog.pg_current_xact_id()::text::integer, null,
        '{"tu_step1_enrollment":"manual-20261118"}'::jsonb)
returning epoch as tu_registered_epoch
\gset
-- 기존 계정 행이 있으면 기본 키 제약으로 거래 전체가 중단됩니다.
commit;
\echo '새 쓰기 화면을 켰습니다. 등록 epoch =' :tu_registered_epoch
