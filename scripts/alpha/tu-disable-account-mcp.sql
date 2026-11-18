-- NOT RUN. 지정 계정이 새 쓰기에서 만든 자료를 영구 삭제합니다.
-- PASTE_OWNER_UUID를 바꾸고, PASTE_DELETE_CONFIRMATION 자리에 DELETE-TU-DATA:<받은 epoch> 전체를 직접 씁니다.
begin;
set local search_path = '';

do $disable$
declare
  target_owner uuid := 'PASTE_OWNER_UUID'::uuid;
  confirmation text := 'PASTE_DELETE_CONFIRMATION';
  expected_epoch int;
begin
  if confirmation !~ '^DELETE-TU-DATA:[1-9][0-9]{0,9}$' then
    raise exception '삭제 확인 문구와 등록 epoch를 확인해 주세요.';
  end if;
  expected_epoch := pg_catalog.split_part(confirmation, ':', 2)::integer;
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
