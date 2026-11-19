-- 총괄 전용. 대상 시험 계정의 TU 자료와 이전 사본을 영구 삭제한다.
-- 실행할 복사본에서 아래 target_email의 NULL 한 곳만 시험 이메일 문자열로 바꾼다.
-- MCP에 BEGIN부터 COMMIT까지 한 번에 보낸다. 결과에는 이메일·UUID·원문이 없다.
-- 예외가 나면 같은 연결에서 ROLLBACK하여 잠금을 해제한다.
begin isolation level repeatable read;
set local search_path = pg_catalog;
set local row_security = off;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

-- 이전/등록과 같은 계정 표를 먼저 잠근다. 대상 행이 이미 없을 때의 동시 등록도 막는다.
-- 이 잠금이 유지되는 동안 다른 계정의 TU 저장도 잠깐 기다릴 수 있다.
lock table flowme_private.tu_accounts_v1 in share row exclusive mode;

do $reset$
declare
  target_email constant text := NULL;
  target_id uuid;
  target_flow_ids text[];
  owned_tables constant text[] := array[
    'tu_accounts_v1', 'tu_folders_v1', 'tu_tasks_v1', 'tu_day_records_v1',
    'tu_ops_v1', 'tu_conflicts_v1', 'tu_repeats_v1', 'tu_occurrences_v1',
    'tu_day_memos_v1', 'tu_migrations_v1', 'tu_migration_ledger_v1',
    'tu_review_items_v1', 'tu_flow_imports_v1', 'tu_flows_v1', 'tu_flow_versions_v1'
  ];
  shared_tables constant text[] := array['tu_erasure_receipts_v1', 'tu_legacy_close_control_v1'];
  expected_tables constant text[] := owned_tables || shared_tables;
  relation_count bigint;
  known_tables boolean;
  phase integer;
  table_name text;
  target_rows bigint;
  peer_rows jsonb;
  legacy_versions jsonb;
  legacy_before jsonb;
  removed jsonb := '{}'::jsonb;
  peers_before jsonb := '{}'::jsonb;
  shared_before jsonb := '{}'::jsonb;
  affected bigint;
begin
  if nullif(btrim(target_email), '') is null then
    raise exception '시험 계정 이메일 한 개를 입력하세요.';
  end if;
  begin
    select u.id into strict target_id
    from auth.users as u
    where lower(u.email) = lower(btrim(target_email))
    for share;
  exception when no_data_found or too_many_rows then
    raise exception '이메일에 일치하는 Auth 계정이 정확히 한 개여야 합니다.';
  end;

  -- Reject new tables or modifying FKs that could cross the reviewed owner boundary.
  select count(*), bool_and(c.relname::text = any(expected_tables))
    into relation_count, known_tables
  from pg_class as c
  where c.relnamespace = 'flowme_private'::regnamespace
    and c.relkind in ('r', 'p', 'f') and starts_with(c.relname::text, 'tu_');
  if relation_count <> cardinality(expected_tables) or known_tables is not true then
    raise exception 'TU 표 목록이 달라졌습니다. 삭제 범위를 다시 확인하세요.';
  end if;

  if exists (
    select 1 from pg_constraint as fk
    join pg_class as parent on parent.oid = fk.confrelid
    join pg_class as child on child.oid = fk.conrelid
    where fk.contype = 'f' and fk.confdeltype in ('c', 'n', 'd')
      and parent.relnamespace = 'flowme_private'::regnamespace and parent.relname::text = any(owned_tables)
      and (child.relnamespace <> parent.relnamespace or child.relname::text <> all(owned_tables)
        or not exists (
          select 1 from generate_subscripts(fk.conkey, 1) as k(pos)
          join pg_attribute as ca on ca.attrelid = child.oid and ca.attnum = fk.conkey[k.pos]
          join pg_attribute as pa on pa.attrelid = parent.oid and pa.attnum = fk.confkey[k.pos]
          where ca.attname = 'owner_id' and pa.attname = 'owner_id'
        ))
  ) then
    raise exception 'TU 계정 경계를 벗어나는 외래 키 연쇄 변경이 있습니다.';
  end if;

  -- A practice reset must not orphan another owner's import, including a restorable copy.
  select array(select f.id from flowme_private.tu_flows_v1 f where f.owner_id=target_id)
    into target_flow_ids;
  if cardinality(target_flow_ids)>0 and (
    exists(select 1 from flowme_private.tu_flow_imports_v1 i
           where i.owner_id<>target_id and i.flow_ref#>>'{flow,flowId}'=any(target_flow_ids))
    or exists(select 1 from flowme_private.tu_migrations_v1 m
              where m.owner_id<>target_id and m.discarded is not null
                and flowme_private.tu_account_redact_v1(m.discarded,target_flow_ids) is distinct from m.discarded)
  ) then
    raise exception '다른 계정의 가져오기 기록이나 복원 사본이 이 계정의 Flow를 참조합니다.';
  end if;

  -- Compare the same committed snapshot plus this transaction's own changes.
  for phase in 1..2 loop
    foreach table_name in array owned_tables loop
      execute format(
        'select coalesce(max(n) filter (where owner_id = $1), 0),
                coalesce(jsonb_object_agg(owner_id::text, n) filter (where owner_id <> $1), ''{}''::jsonb)
           from (select owner_id, count(*) as n from flowme_private.%I group by owner_id) as by_owner',
        table_name
      ) into target_rows, peer_rows using target_id;

      if phase = 1 then
        removed := removed || jsonb_build_object(table_name, target_rows);
        peers_before := peers_before || jsonb_build_object(table_name, peer_rows);
      elsif target_rows <> 0 or peer_rows is distinct from (peers_before -> table_name) then
        raise exception '대상 잔여 행 또는 다른 계정의 행 수 변화: %', table_name;
      end if;
    end loop;

    foreach table_name in array shared_tables loop
      execute format('select count(*) from flowme_private.%I', table_name) into target_rows;
      if phase = 1 then
        shared_before := shared_before || jsonb_build_object(table_name, target_rows);
      elsif target_rows is distinct from (shared_before ->> table_name)::bigint then
        raise exception '공용 TU 표의 행 수 변화: %', table_name;
      end if;
    end loop;

    -- Check identity and row version of every legacy account without reading its document.
    select coalesce(jsonb_object_agg(a.owner_id::text, a.xmin::text), '{}'::jsonb)
      into legacy_versions from public.flowme_alpha_accounts as a;

    if phase = 1 then
      legacy_before := legacy_versions;
      -- Published versions are immutable while their TU owner row exists. Delete the root
      -- first and let the installed owner-scoped FKs remove all children in this statement.
      delete from flowme_private.tu_accounts_v1 as a where a.owner_id = target_id;
      get diagnostics affected = row_count;
      if affected is distinct from (removed ->> 'tu_accounts_v1')::bigint then
        raise exception 'TU 계정 삭제 행 수가 사전 확인과 다릅니다.';
      end if;
      set constraints all immediate;
    elsif legacy_versions is distinct from legacy_before then
      raise exception '기존 Alpha 계정 행 또는 행 버전이 달라졌습니다.';
    end if;
  end loop;

  perform set_config('flowme.tu_reset_result', jsonb_build_object(
    'status', case when affected = 0 then 'ALREADY_LEGACY' else 'RESET_TO_LEGACY' end,
    'removedByTable', removed, 'targetRowsRemaining', 0,
    'peerCountsUnchanged', true, 'sharedCountsUnchanged', true, 'legacyRowsUnchanged', true
  )::text, true);
end;
$reset$;

select current_setting('flowme.tu_reset_result')::jsonb as result;
commit;
