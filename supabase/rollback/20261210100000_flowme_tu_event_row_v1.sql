-- Rollback of 20261210100000_flowme_tu_event_row_v1 (DRAFT · 적용 금지, 12/9). 일정 줄 서버 쪽을 next15 상태로 되돌린다.
-- 순서: 먼저 앱의 일정 쓰기 스위치(EVENT_ROW_WRITE)를 끈 빌드를 배포해 새 task.kind가 나가지 않게 한다. 대기열에 남은
-- task.kind는 이 rollback 뒤 'shape'로 거절된다(저장 실패로 보임, 데이터는 그대로).
-- 행은 고치지 않는다. 이미 쓰인 ext.event·ext.kind_mark는 남는다: 옛 앱과 스위치 꺼진 앱은 그 줄을 할 일로 읽는다
-- (readEvent가 꺼져 있으면 null). 다시 적용하면 그대로 일정으로 돌아온다. 표시를 지우려면 따로 승인받은 데이터 변경이다.
--   tu_operation_internal_v1, tu_apply_internal_v1: 표식(FLOWME-EVENT-ROW-BEGIN … END) 사이를 지워 기준 지문으로.
--   tu_alarm_summary_v1: 20261207120000 원문 본문으로 다시 만든다(기준 지문 확인). 일정 없는 날의 값은 전후 같다.
--     알림 줄 전이라 이 함수가 없으면 건너뛴다(마이그레이션도 건너뛰었다).
--   tu_task_kind_op_v1, tu_event_valid_v1: 지운다(다른 함수가 부르지 않는다: 위 셋이 먼저 빠지므로).
-- 0이 먼저 네 함수의 지금 지문을 본다(Codex FIX 6): 이 마이그레이션이 적용한 그대로이거나 이미 기준이어야 진행한다.
-- 그 뒤 다른 마이그레이션이 아침 요약이나 디스패처를 고쳤으면 아무것도 바꾸지 않고 HOLD한다(그 마이그레이션부터 되돌린다).
-- md5 of prosrc (\r removed): after (로컬 계산 12/9, 마이그레이션의 FILL 자리와 같아야 한다) → base
--   tu_operation_internal_v1(jsonb,jsonb)     a61ae0bd8ba0d2d44e06d53396b07f4e  →  df04b02ca482f8f34a9e7a9aa4360e64
--   tu_apply_internal_v1(text,text,boolean)   6d4705165b9353664ad5d81115561b4a  →  fe00f0f1a61ec75f111b7f68f7830915
--   tu_alarm_summary_v1(uuid,date)            f6b4267d7dbc8be4979d80501abfcdc7  →  dd58e0e53aad55cfc37f7ebf010d3b0f
--   tu_task_kind_op_v1(jsonb,jsonb)           c5db1c560d4d143248cf95c42505235c  →  (없음)
--   tu_event_valid_v1(jsonb)                  782d6b91b4fa590963d2aedfb2e78094  →  (없음)
-- 지울 두 함수(kind_op, event_valid)는 적용 지문 그대로이거나 이미 없어야 하고, 위 넷 말고 그 둘을 부르는 함수가 있으면
-- HOLD한다(Codex 3차 FIX 8, 원칙 F: 지운 뒤 그 호출이 깨지지 않게).
--   리허설에서 적용 지문이 다르게 나오면 이 표와 아래 0을 같이 고친다.
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';

-- 0. 바꾸기 전에 지금 지문을 본다. 기준이거나 이 마이그레이션의 적용 지문이어야 한다(없는 함수는 이미 지워진 것).
do $guard$
declare r record; got text;
begin
  for r in select * from (values
      ('tu_operation_internal_v1(jsonb,jsonb)','df04b02ca482f8f34a9e7a9aa4360e64','a61ae0bd8ba0d2d44e06d53396b07f4e'),
      ('tu_apply_internal_v1(text,text,boolean)','fe00f0f1a61ec75f111b7f68f7830915','6d4705165b9353664ad5d81115561b4a'),
      ('tu_alarm_summary_v1(uuid,date)','dd58e0e53aad55cfc37f7ebf010d3b0f','f6b4267d7dbc8be4979d80501abfcdc7'),
      ('tu_task_kind_op_v1(jsonb,jsonb)',null,'c5db1c560d4d143248cf95c42505235c'),
      ('tu_event_valid_v1(jsonb)',null,'782d6b91b4fa590963d2aedfb2e78094')
    ) v(signature,base_md5,applied_md5) loop
    select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if r.signature='tu_alarm_summary_v1(uuid,date)' and got is null then continue; end if;  -- 알림 줄 전: 없음
    if got is distinct from r.base_md5 and got is distinct from r.applied_md5 then
      raise exception 'HOLD: % is % (expected % or %): something changed it after 20261210100000',
        r.signature,got,coalesce(r.base_md5,'absent'),r.applied_md5;
    end if;
  end loop;
  select string_agg(n.nspname||'.'||p.proname,', ') into got from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where (p.prosrc like '%tu_event_valid_v1%' or p.prosrc like '%tu_task_kind_op_v1%')
      and not (n.nspname='flowme_private' and p.proname in
        ('tu_operation_internal_v1','tu_task_kind_op_v1','tu_alarm_summary_v1','tu_event_valid_v1'));
  if got is not null then raise exception 'HOLD: % calls a function this rollback drops',got; end if;
end;
$guard$;

do $unpatch$
declare
  piece record; fn regprocedure; body text; ddl text; next_body text; b integer; e integer;
  marker_begin text:='/* FLOWME-EVENT-ROW-BEGIN */'; marker_end text:='/* FLOWME-EVENT-ROW-END */';
begin
  for piece in select * from (values
      ('tu_operation_internal_v1(jsonb,jsonb)','before','df04b02ca482f8f34a9e7a9aa4360e64'),
      ('tu_apply_internal_v1(text,text,boolean)','before','fe00f0f1a61ec75f111b7f68f7830915')
    ) v(signature,place,base_md5) loop
    fn:=to_regprocedure('flowme_private.'||piece.signature);
    if fn is null then raise exception 'HOLD: % missing',piece.signature; end if;
    select replace(p.prosrc,E'\r',''),replace(pg_get_functiondef(p.oid),E'\r','') into strict body,ddl from pg_proc p where p.oid=fn;
    if md5(body)=piece.base_md5 then continue; end if;  -- already back
    b:=strpos(body,marker_begin); e:=strpos(body,marker_end);
    if b=0 or e<b or strpos(substr(body,b+1),marker_begin)>0 then
      raise exception 'HOLD: % markers not found once (md5 %)',piece.signature,md5(body);
    end if;
    -- 'before': "BEGIN */\n…END */\n" 앞에 끼웠다. 'after': 앵커 뒤 "\nBEGIN */…END */".
    next_body:=case piece.place
      when 'before' then substr(body,1,b-1)||substr(body,e+length(marker_end)+1)
      else substr(body,1,b-2)||substr(body,e+length(marker_end)) end;
    if md5(next_body)<>piece.base_md5 then
      raise exception 'HOLD: % would not return to base (got %)',piece.signature,md5(next_body);
    end if;
    execute replace(ddl,body,next_body);
    select md5(replace(p.prosrc,E'\r','')) into body from pg_proc p where p.oid=fn;
    if body<>piece.base_md5 then raise exception 'VERIFY % got %',piece.signature,body; end if;
  end loop;
end;
$unpatch$;
-- 아침 요약: 20261207120000의 본문 그대로(줄바꿈 하나까지). 아래에서 기준 지문을 확인한다.
do $summary_body$
begin
  -- 12/9 총괄 결정 '나': 아침 요약은 알림 줄(20261207120000)이 만든다. 없으면 건너뛴다(알림 줄이 들어온 뒤 다시 돌리면 이것만 바뀐다).
  if pg_catalog.to_regprocedure('flowme_private.tu_alarm_summary_v1(uuid,date)') is null then return; end if;
  execute $ddl$create or replace function flowme_private.tu_alarm_summary_v1(actor uuid, today date)
returns jsonb language sql stable security invoker set search_path = '' as $body$
  with live as materialized (
    select t.*,p.title as parent_title
    from flowme_private.tu_tasks_v1 t
    left join flowme_private.tu_tasks_v1 p on p.owner_id=t.owner_id and p.id=t.parent_id
    where t.owner_id=actor and t.deleted_at is null and t.status='open'
      and (t.parent_id is null or (t.do_unit<>'none' and t.do_date is not null))
      and (t.repeat_from->>'migration_series') is distinct from t.id
      and flowme_private.tu_alarm_folder_live_v1(actor,t.folder_id)
      and flowme_private.tu_alarm_parents_live_v1(actor,t.id,t.parent_id)
  ), todays as materialized (
    select 'task'::text as item_kind,id,title,do_unit,do_date,do_time,due_date,sort_key,parent_title from live
    where (do_unit='day' and do_date=today) or due_date=today
    union all
    select 'repeat',r.series_id,r.title,'day',r.round_day,r.start_time,null::date,''::text,null::text
    from flowme_private.tu_alarm_rounds_v1(actor,today,today) r
    join flowme_private.tu_repeats_v1 s on s.owner_id=actor and s.id=r.series_id
    where flowme_private.tu_alarm_folder_live_v1(actor,s.folder_id)
  ), suppressed as (
    select distinct l.kind,l.item_key,l.round_day,l.start_min
    from flowme_private.tu_alarm_log_v1 l where l.owner_id=actor and l.carry_day=today and l.state='quiet'
  ), carry as materialized (
    select s.*, item.title, exists(select from todays t where t.item_kind=s.kind and t.id=s.item_key
      and (s.kind='task' or t.do_date=s.round_day)) as already_counted
    from suppressed s
    cross join lateral flowme_private.tu_alarm_items_v1(actor,s.round_day,s.round_day,
      time '00:00'+s.start_min*interval '1 minute') item
    where item.kind=s.kind and item.item_key=s.item_key and not item.item_off
  ), first_due as (select * from todays where due_date=today order by do_time nulls last,sort_key,id limit 1),
  first_timed as (select * from todays where do_unit='day' and do_date=today and do_time is not null
                  order by do_time,sort_key,item_kind,id limit 1),
  first_two as (select * from todays order by do_time nulls last,sort_key,item_kind,id limit 2)
  select jsonb_build_object(
    'total',(select count(*) from todays),'due',(select count(*) from todays where due_date=today),
    'overdue',(select count(*) from live where not (coalesce(own_values,'{}'::jsonb) ? 'milestone') and
      (due_date<today or (due_date is null and do_date is not null and case do_unit
        when 'day' then do_date when 'week' then do_date+6
        when 'month' then (date_trunc('month',do_date)+interval '1 month - 1 day')::date
        when 'year' then (date_trunc('year',do_date)+interval '1 year - 1 day')::date end<today))),
    'firstDue',(select title from first_due),'firstDueParent',(select parent_title from first_due),
    'firstTimed',(select jsonb_build_object('time',to_char(do_time,'HH24:MI'),'title',title,'parent',parent_title) from first_timed),
    'titles',coalesce((select jsonb_agg(title order by do_time nulls last,sort_key,item_kind,id) from first_two),'[]'::jsonb),
    'titleParents',coalesce((select jsonb_agg(parent_title order by do_time nulls last,sort_key,item_kind,id) from first_two),'[]'::jsonb),
    'quietCount',(select count(*) from carry),'quietExtra',(select count(*) from carry where not already_counted),
    'firstQuiet',(select title from carry order by already_counted,round_day,start_min,kind,item_key limit 1))
$body$$ddl$;
end;
$summary_body$;
do $summary$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p
    where p.oid=to_regprocedure('flowme_private.tu_alarm_summary_v1(uuid,date)');
  if got is null then return; end if;  -- 알림 줄 전: 없음
  if got is distinct from 'dd58e0e53aad55cfc37f7ebf010d3b0f' then raise exception 'VERIFY tu_alarm_summary_v1 got %',got; end if;
end;
$summary$;

drop function if exists flowme_private.tu_task_kind_op_v1(jsonb,jsonb);
drop function if exists flowme_private.tu_event_valid_v1(jsonb);

commit;
