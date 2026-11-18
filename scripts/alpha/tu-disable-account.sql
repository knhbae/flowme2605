-- NOT RUN. 지정한 계정이 새 쓰기 화면에서 만든 할 일, 메모, 폴더와 작업 기록을 영구 삭제합니다.
-- psql에서 tu_owner에 대상 UUID, tu_expected_epoch에 켤 때 받은 번호를 지정합니다.
-- 해당 계정의 새 쓰기 자료를 지우려면 tu_confirm에 DELETE-TU-DATA를 직접 지정하세요.
\set ON_ERROR_STOP on
begin;
set local search_path = '';

-- 따옴표 처리된 psql 값을 이 거래 안에서만 사용합니다.
select pg_catalog.set_config('flowme_tu.target_owner', (:'tu_owner'::uuid)::text, true) is not null as owner_set,
       pg_catalog.set_config('flowme_tu.expected_epoch', (:'tu_expected_epoch'::integer)::text, true) is not null as epoch_set,
       pg_catalog.set_config('flowme_tu.confirmation', :'tu_confirm', true) is not null as confirmation_set
\gset

do $disable$
declare
  target_owner uuid := pg_catalog.current_setting('flowme_tu.target_owner')::uuid;
  expected_epoch int := pg_catalog.current_setting('flowme_tu.expected_epoch')::integer;
begin
  if pg_catalog.current_setting('flowme_tu.confirmation') is distinct from 'DELETE-TU-DATA' then
    raise exception '삭제 확인 문구가 일치하지 않습니다.';
  end if;
  -- 쓰기 요청과 같은 계정 행을 잠근 뒤 등록 상태를 검사합니다.
  perform 1 from flowme_private.tu_accounts_v1 a where a.owner_id = target_owner
    and a.state = 'moved' and a.schema_version = 1 and a.migration_id is null
    and a.settings->>'tu_step1_enrollment' = 'manual-20261118' and a.epoch = expected_epoch
    for update;
  if not found then raise exception '대상 계정의 등록 상태 또는 epoch가 일치하지 않습니다.'; end if;
  if exists (select 1 from flowme_private.tu_day_records_v1 r where r.owner_id = target_owner and r.source = 'migration') then
    raise exception '옮겨 온 기록이 있어 삭제를 중단합니다.';
  end if;

  delete from flowme_private.tu_conflicts_v1 where owner_id = target_owner;
  delete from flowme_private.tu_ops_v1 where owner_id = target_owner;
  delete from flowme_private.tu_day_records_v1 where owner_id = target_owner;
  delete from flowme_private.tu_tasks_v1 where owner_id = target_owner;
  delete from flowme_private.tu_folders_v1 where owner_id = target_owner;
  delete from flowme_private.tu_accounts_v1 where owner_id = target_owner and epoch = expected_epoch;
end;
$disable$;
commit;
\echo '해당 계정의 새 쓰기 자료를 지우고 화면을 껐습니다.'
