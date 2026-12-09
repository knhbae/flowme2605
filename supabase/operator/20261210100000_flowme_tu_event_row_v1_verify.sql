-- 읽기 전용 확인: 20261210100000_flowme_tu_event_row_v1 적용 직전·직후에 같은 세션 설정으로 돌려 두 결과를 비교한다.
-- 아무것도 쓰지 않는다(read only 트랜잭션, 마지막에 rollback). pooler가 PGOPTIONS를 무시하므로 BEGIN READ ONLY로 감싼다.
-- 기존 데이터 영향 0: 적용 전후로 2·3·4가 같아야 한다. 1은 적용 뒤 FILL 값과 같아야 한다.
begin read only;
set local search_path=pg_catalog;

-- 1. 지문
select p.proname, pg_get_function_identity_arguments(p.oid) as args, md5(replace(p.prosrc,E'\r','')) as md5,
       has_function_privilege('authenticated',p.oid,'execute') as authenticated_exec,
       has_function_privilege('anon',p.oid,'execute') as anon_exec
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='flowme_private' and p.proname in
  ('tu_event_valid_v1','tu_task_kind_op_v1','tu_operation_internal_v1','tu_operation_internal_v2','tu_alarm_summary_v1','tu_apply_internal_v1')
order by 1,2;

-- 2. 일정 표시·종류 표식이 붙은 행 (적용 직후 0이어야 한다: 마이그레이션은 행을 고치지 않는다)
select count(*) filter (where ext ? 'event') as event_rows, count(*) filter (where ext ? 'kind_mark') as kind_marks
from flowme_private.tu_tasks_v1;

-- 3. 행 지문: 수, 최근 수정, 내용 해시 (전후 같아야 한다; 그 사이 사용자가 쓰면 달라지므로 쓰기가 없는 시각에 돌린다)
select count(*) as tasks, max(updated_at) as last_update, max(seq) as max_seq,
       md5(string_agg(id||':'||seq||':'||md5(ext::text)||':'||md5(coalesce(own_values::text,'')),',' order by owner_id,id)) as rows_md5
from flowme_private.tu_tasks_v1;
select count(*) as ops, max(server_at) as last_op from flowme_private.tu_ops_v1;

-- 4. 아침 요약이 같은지: 일정 행이 0이면 패치 전후 값이 같아야 한다. 계정마다 오늘(서울) 값.
select a.owner_id, flowme_private.tu_alarm_summary_v1(a.owner_id,(now() at time zone 'Asia/Seoul')::date) as summary
from flowme_private.tu_accounts_v1 a order by a.owner_id;

rollback;
