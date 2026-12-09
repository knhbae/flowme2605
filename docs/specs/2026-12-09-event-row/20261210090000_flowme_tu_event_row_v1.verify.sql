-- 읽기 전용 확인. 적용 전·후 모두 BEGIN READ ONLY 안에서 돌린다(pooler는 PGOPTIONS를 무시한다).
-- 적용 전: (1)·(2)·(3)이 기준값. 적용 후: (1) 지문이 next 값, (2)·(3)이 적용 전과 같아야 기존 데이터 영향 0.
begin read only;

-- (1) 함수 지문
select p.oid::regprocedure as fn, md5(replace(p.prosrc,E'\r','')) as md5
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='flowme_private'
  and p.proname in ('tu_event_valid_v1','tu_task_kind_op_v1','tu_operation_internal_v1','tu_alarm_summary_v1','tu_dispatch_stage3')
order by 1;
-- 기준: tu_operation_internal_v1 df04b02ca482f8f34a9e7a9aa4360e64, tu_alarm_summary_v1 dd58e0e53aad55cfc37f7ebf010d3b0f,
--       tu_dispatch_stage3 6904f43bf34e4d7805321f6cddec379c (이번에는 바뀌지 않아야 한다)
-- 적용 후: 78ca01d20e92d3b6d681de600662b191 / d5bc915e56702cfe5fe78dc8c2cd5532, 새 함수 f8ceef5e… / c2364059…

-- (2) 일정 표시가 붙은 행: 적용 직후 0 (아무 행도 바꾸지 않는다)
select (select count(*) from flowme_private.tu_tasks_v1 where ext ? 'event') as task_events,
       (select count(*) from flowme_private.tu_repeats_v1 where ext ? 'event') as repeat_events;

-- (3) 행 지문: 적용 직전·직후(같은 창 안, 쓰기가 없을 때) 같은 값이어야 한다. 그 사이 사용자 쓰기가 있으면
--     updated_at이 적용 시각보다 늦은 행만 다르고, 그 행들의 op 기록(tu_ops_v1)에 task.kind가 없어야 한다.
select count(*) as tasks, max(updated_at) as last_update,
       md5(string_agg(md5(t::text),'' order by owner_id,id)) as tasks_hash
from flowme_private.tu_tasks_v1 t;
select count(*) as ops, max(server_at) as last_op from flowme_private.tu_ops_v1;

-- (4) 권한: 새 함수는 아무 역할에도 열려 있지 않다
select p.oid::regprocedure, r.rolname, has_function_privilege(r.rolname,p.oid,'execute') as can_run
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
cross join (values ('anon'),('authenticated'),('service_role')) r(rolname)
where n.nspname='flowme_private' and p.proname in ('tu_event_valid_v1','tu_task_kind_op_v1');

-- (5) 아침 요약이 그대로인지: 사용자 한 명(총괄이 고른 테스트 계정)의 오늘 요약을 적용 전·후 비교한다.
-- select flowme_private.tu_alarm_summary_v1('<test owner uuid>'::uuid, current_date);

rollback;
