-- DRAFT · 적용 금지 (12/9). 일정 줄 2단계: 서버 쪽. 사용자 승인 12/9 '오케이 ㄱ' (시안 ux-eval/core-row v3.3 3절,
-- DECISIONS-NOW 12/9 일정 규칙). 설계: planning/20261117-talk/briefs/event-line-design-20261209.md.
-- 운영 적용은 총괄이 백업과 md5(prosrc) 확인 뒤에 한다. 이 파일은 리허설 전까지 스스로 멈춘다(아래 0, FILL-AT-REHEARSAL).
-- 같은 날 core-row 세션 초안(docs/specs/2026-12-09-event-row, 20261210090000)을 운영 구조와 대조해 고친 판이다. 차이:
--   a. ext.event 모양 검사가 do_date에 묶이지 않는다. 옛 앱이 여러 날 일정의 시작일을 끝 날 뒤로 옮겨도(task.move는
--      ext를 안 본다) 일정이 할 일로 바뀌어 읽히지 않는다. end가 시작보다 앞이거나 같으면 읽을 때 하루 일정으로 본다.
--      end의 범위(시작 뒤, 366일 안)는 쓸 때(task.kind)만 막는다.
--   b. next15 SQL 줄(알림 00·01·02 → item 6 → fix1 → repeat_stop)이 먼저 적용돼 있어야 한다. 그 줄이
--      tu_alarm_summary_v1을 만들고 tu_operation_internal_v2(시리즈 op 말고는 v1으로 넘김)를 더한다. 없으면 HOLD.
--   c. 날짜 문자열은 pg_input_is_valid(text,'date')로 본다(PG 17, 운영 확인 12/9). '2026-02-30'에서 예외가 나지 않는다.
--   d. 적용 전 막이에 groups.kind 표식이 없는지도 본다.
--
-- 저장: tu_tasks_v1.ext.event. 새 칸·새 표·트리거·행 변환 없음.
--   ext.event = {"v":1}                       일정. do_date 있으면 그날(시각은 do_time), do_unit='none'이면 소제목
--   ext.event = {"v":1,"end":"2026-12-27"}    여러 날 일정: do_date가 시작, end가 끝
-- ext를 통째로 쓰는 task 쓰기는 없다(12/9 운영 읽기 확인): tu_put_internal_v1은 ext를 안 넣고(기본 {}), 하는 중·진행
-- 함수는 ||/- 로 합치고, tu_flow_publish_v1/v2의 ext=excluded.ext는 앱 서버(server/flow-import.ts)가 {...task.ext}로 만든
-- 행이다. own_values에 두지 않는 까닭: readOwnValues(model/task-extra.ts)가 모르는 키를 버려서, 옛 앱이 장소·비용을
-- 고치면 표시가 지워진다.
-- 끝냄 상태(status, done_on)는 건드리지 않는다. 바꿔도 끝낸 기록은 남고, 되돌리면 그대로 돌아온다.
--
-- 바뀌는 것 (모두 flowme_private, 실행 권한은 기존처럼 막힘):
--   1. tu_event_valid_v1(jsonb)              new  ext.event 모양
--   2. tu_task_kind_op_v1(jsonb,jsonb)       new  task.kind: set {to:'event'|'task', end?} / undo {undoOf}
--   3. tu_operation_internal_v1(jsonb,jsonb) 표식 사이 한 갈래 (기준 df04b02ca482f8f34a9e7a9aa4360e64 = 운영 12/9 = next15)
--   4. tu_alarm_summary_v1(uuid,date)        아침 요약 'overdue'에서 일정 제외 (기준 dd58e0e53aad55cfc37f7ebf010d3b0f)
-- 반복 일정(tu_repeats_v1.ext.event, tu_dispatch_stage3의 repeat.kind)은 2b로 나눈다. 이 파일에는 없다.
-- 다음 지문(표식 포함 본문의 md5, \r 제거)은 로컬 계산값이다. 리허설에서 같으면 FILL 자리에 넣는다:
--   scratch D:\flowme-claude-scratch\event-line-20261209\next-md5.cjs 가 이 파일과 기준 본문으로 계산한다.
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';

-- 0. 기준 지문과 전제.
do $guard$
declare r record; got text; rehearsal boolean:=coalesce(pg_catalog.current_setting('flowme.event_row_rehearsal',true),'')='on';
begin
  for r in select * from (values
      ('tu_event_valid_v1(jsonb)',null::text,'FILL-AT-REHEARSAL'),
      ('tu_task_kind_op_v1(jsonb,jsonb)',null::text,'FILL-AT-REHEARSAL'),
      ('tu_operation_internal_v1(jsonb,jsonb)','df04b02ca482f8f34a9e7a9aa4360e64','FILL-AT-REHEARSAL'),
      ('tu_alarm_summary_v1(uuid,date)','dd58e0e53aad55cfc37f7ebf010d3b0f','FILL-AT-REHEARSAL'),
      -- 읽기만: next15 줄이 끝난 상태여야 한다(v2가 시리즈 밖 op를 v1으로 넘긴다).
      ('tu_operation_internal_v2(jsonb,jsonb)','b4a3b6efce159b007ae2c66178e773f4','b4a3b6efce159b007ae2c66178e773f4'),
      ('tu_task_ongoing_op_v1(jsonb,jsonb)','b6395a85f41e4d30080ce90fa4d802df','b6395a85f41e4d30080ce90fa4d802df')
    ) v(signature,base_md5,applied_md5) loop
    select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if r.applied_md5='FILL-AT-REHEARSAL' then
      if not rehearsal then raise exception 'DRAFT: fill the applied md5 at rehearsal first (%)',r.signature; end if;
      if got is distinct from r.base_md5 then raise exception 'REHEARSAL: start from the base (% got %)',r.signature,got; end if;
      continue;
    end if;
    if got is distinct from r.base_md5 and got is distinct from r.applied_md5 then
      raise exception 'HOLD: % expected % or % got % (apply the next15 SQL line first)',r.signature,r.base_md5,r.applied_md5,got;
    end if;
  end loop;
  if to_regprocedure('flowme_private.tu_keys_internal_v1(jsonb,text[],text[])') is null
     or to_regprocedure('flowme_private.tu_text_internal_v1(jsonb,integer,integer)') is null
     or to_regprocedure('flowme_private.tu_uint_internal_v1(jsonb)') is null then
    raise exception 'HOLD: helper missing';
  end if;
  -- 기존 데이터 영향 0의 전제: 아직 어떤 행에도 일정 표시나 종류 표식이 없다(새 함수가 없을 때, 곧 첫 적용).
  -- rollback 뒤 다시 적용할 때는 이 기능이 쓴 표시가 남아 있다(rollback은 행을 안 고친다). task.kind 영수증이 있으면
  -- 그 표시는 이 기능의 것이라 막지 않는다. 영수증 없이 표시가 있으면 누가 썼는지 모르므로 멈춘다.
  if to_regprocedure('flowme_private.tu_task_kind_op_v1(jsonb,jsonb)') is null
     and exists(select from flowme_private.tu_tasks_v1 t where t.ext ? 'event' or t.groups ? 'kind')
     and not exists(select from flowme_private.tu_ops_v1 o where o.kind='task.kind') then
    raise exception 'EVENT_ROWS_EXIST: ext.event or groups.kind is already on some task rows';
  end if;
end;
$guard$;

-- 1. ext.event 모양만 본다(날짜와 무관). 앱 readEvent(model/event-read.ts, 3단계)도 같은 규칙.
create or replace function flowme_private.tu_event_valid_v1(v jsonb)
returns boolean language sql immutable security invoker set search_path=''
as $event$
  select coalesce(pg_catalog.jsonb_typeof(v)='object'
    and v->'v'='1'::jsonb
    and v - array['v','end'] = '{}'::jsonb
    and (not v ? 'end' or (pg_catalog.jsonb_typeof(v->'end')='string'
      and (v->>'end') ~ '^\d{4}-\d{2}-\d{2}$' and pg_catalog.pg_input_is_valid(v->>'end','date'))),false)
$event$;
revoke all on function flowme_private.tu_event_valid_v1(jsonb) from public,anon,authenticated,service_role;

-- 2. task.kind. 계정·세대·영수증 멱등(같은 opId → 저장된 답)은 tu_apply의 몫(task.ongoing과 같다).
--    set:  {opId,kind:'task.kind',id,at,base,action:'set',to:'event'|'task'[,end]}
--    undo: {opId,kind:'task.kind',id,at,base,action:'undo',undoOf}
--    다른 기기가 base 뒤에 종류를 바꿨으면 kept-other. 하위 할 일도 일정이 될 수 있다(어디든 놓임).
--    이정표(own_values.milestone)는 일정으로 바꾸지 않는다('shape'): 이정표는 Flow 기준 날이고 날짜 연결이 걸려 있다.
--    end: 하루 단위(do_unit 'day')이고, 시작 뒤 366일 안. 날짜를 옮기며 end를 바꿀 때 앱은 task.move 다음에 이 op를 같은
--    묶음에 넣는다(순서대로 적용되므로 새 do_date로 검사한다).
create or replace function flowme_private.tu_task_kind_op_v1(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path=''
as $kind$
declare
  actor uuid:=auth.uid(); tid text:=op->>'id'; act text:=op->>'action'; n bigint:=(mark->>'s')::bigint;
  task flowme_private.tu_tasks_v1%rowtype; receipt flowme_private.tu_ops_v1%rowtype;
  cur jsonb; nxt jsonb; e jsonb; account_epoch bigint; by_other boolean;
begin
  if not flowme_private.tu_keys_internal_v1(op,
       array['opId','kind','id','at','base','action'] || case act when 'undo' then array['undoOf'] else array['to'] end,
       case act when 'set' then array['end'] else array[]::text[] end)
     or act is null or act not in ('set','undo')
     or not flowme_private.tu_text_internal_v1(op->'id',1,160)
     or not flowme_private.tu_uint_internal_v1(op->'base')
     or (act='set' and coalesce(op->>'to','') not in ('event','task'))
     or (act='set' and op->>'to'='task' and op ? 'end')
     or (act='undo' and not flowme_private.tu_text_internal_v1(op->'undoOf',1,160)) then
    raise exception using errcode='TU001',message='shape';
  end if;
  select a.epoch into account_epoch from flowme_private.tu_accounts_v1 a
    where a.owner_id=actor and a.settings->>'ui_preview'='today-v4';
  if not found then raise exception using errcode='TU001',message='shape'; end if;
  select t.* into task from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=tid for update;
  if not found or task.deleted_at is not null then raise exception using errcode='TU001',message='missing'; end if;
  cur:=case when flowme_private.tu_event_valid_v1(task.ext->'event') then task.ext->'event' end;
  by_other:=(task.groups#>>'{kind,d}') is distinct from (mark->>'d')
    and coalesce((task.groups#>>'{kind,s}')::bigint > (op->>'base')::bigint,false);

  if act='set' then
    if op->>'to'='event' then
      if coalesce(task.own_values,'{}'::jsonb) ? 'milestone' then raise exception using errcode='TU001',message='shape'; end if;
      nxt:=pg_catalog.jsonb_build_object('v',1)
        ||case when op ? 'end' then pg_catalog.jsonb_build_object('end',op->'end') else '{}'::jsonb end;
      if not flowme_private.tu_event_valid_v1(nxt)
         or (op ? 'end' and (task.do_unit<>'day' or task.do_date is null
             or (op->>'end')::date<=task.do_date or (op->>'end')::date>task.do_date+366)) then
        raise exception using errcode='TU001',message='date';
      end if;
    end if;
    if coalesce(cur,'null'::jsonb) is not distinct from coalesce(nxt,'null'::jsonb) then return '{"result":"noop"}'::jsonb; end if;
    if by_other then return '{"result":"kept-other"}'::jsonb; end if;
    update flowme_private.tu_tasks_v1 t set
      ext=case when nxt is null then t.ext-'event' else t.ext||pg_catalog.jsonb_build_object('event',nxt) end,
      groups=t.groups||pg_catalog.jsonb_build_object('kind',mark),seq=n,updated_at=pg_catalog.now()
      where t.owner_id=actor and t.id=tid;
    return pg_catalog.jsonb_build_object('result','applied','effect',pg_catalog.jsonb_build_object('action','set',
      'before',coalesce(cur,'null'::jsonb),'after',coalesce(nxt,'null'::jsonb)));
  end if;

  select o.* into receipt from flowme_private.tu_ops_v1 o where o.owner_id=actor and o.op_id=op->>'undoOf';
  if receipt.kind is distinct from 'task.kind' or receipt.result not in ('applied','revived') or receipt.entity_id<>tid
     or receipt.device_id<>mark->>'d' or receipt.epoch<>account_epoch or receipt.payload->>'action'='undo'
     or receipt.effect is null or receipt.effect ? 'undone_by' then
    raise exception using errcode='TU001',message='undo-missing';
  end if;
  e:=receipt.effect;
  -- 그 사이 아무도 종류를 바꾸지 않았을 때만 되돌린다.
  if coalesce(cur,'null'::jsonb) is distinct from coalesce(e->'after','null'::jsonb) then return '{"result":"kept-other"}'::jsonb; end if;
  update flowme_private.tu_tasks_v1 t set
    ext=case when coalesce(e->'before','null'::jsonb)='null'::jsonb then t.ext-'event'
      else t.ext||pg_catalog.jsonb_build_object('event',e->'before') end,
    groups=t.groups||pg_catalog.jsonb_build_object('kind',mark),seq=n,updated_at=pg_catalog.now()
    where t.owner_id=actor and t.id=tid;
  update flowme_private.tu_ops_v1 o set effect=o.effect||pg_catalog.jsonb_build_object('undone_by',op->>'opId')
    where o.owner_id=actor and o.op_id=receipt.op_id;
  return '{"result":"applied"}'::jsonb;
end;
$kind$;
revoke all on function flowme_private.tu_task_kind_op_v1(jsonb,jsonb) from public,anon,authenticated,service_role;

-- 3·4. 기존 두 함수에 표식 사이로만 더한다(20261207110000 alarm_wire와 같은 방식). 표식과 그 사이를 지우면 원문 지문으로
-- 돌아간다(rollback이 그렇게 한다).
do $patch$
declare
  piece record; fn regprocedure; original_body text; original_ddl text; next_body text; anchor_pos integer;
  rehearsal boolean:=coalesce(pg_catalog.current_setting('flowme.event_row_rehearsal',true),'')='on';
begin
  for piece in select * from (values
      ('tu_operation_internal_v1(jsonb,jsonb)',
       $anchor$ if op->>'kind'='task.ongoing' then$anchor$,
       'before',
       $add$ if op->>'kind'='task.kind' then
   return flowme_private.tu_task_kind_op_v1(op,mark);
 end if;
$add$,
       'df04b02ca482f8f34a9e7a9aa4360e64','FILL-AT-REHEARSAL'),
      -- 일정은 밀리지 않는다: 'overdue' 수에서만 뺀다. live에서는 빼지 않으므로 오늘 일정은 total과 첫 두 제목에 남는다.
      ('tu_alarm_summary_v1(uuid,date)',
       $anchor$    'overdue',(select count(*) from live where not (coalesce(own_values,'{}'::jsonb) ? 'milestone') and$anchor$,
       'after',
       $add$ not (ext ? 'event') and
$add$,
       'dd58e0e53aad55cfc37f7ebf010d3b0f','FILL-AT-REHEARSAL')
    ) v(signature,anchor,place,addition,base_md5,next_md5) loop
    if piece.next_md5='FILL-AT-REHEARSAL' and not rehearsal then raise exception 'DRAFT: %',piece.signature; end if;
    fn:=to_regprocedure('flowme_private.'||piece.signature);
    select replace(p.prosrc,E'\r',''),replace(pg_get_functiondef(p.oid),E'\r','') into strict original_body,original_ddl
      from pg_proc p where p.oid=fn;
    if md5(original_body)=piece.next_md5 then continue; end if;
    if md5(original_body)<>piece.base_md5 then
      raise exception 'BASE_CHANGED % expected % got %',piece.signature,piece.base_md5,md5(original_body);
    end if;
    anchor_pos:=strpos(original_body,piece.anchor);
    if anchor_pos=0 or strpos(substr(original_body,anchor_pos+1),piece.anchor)>0 then
      raise exception 'ANCHOR % not found once',piece.signature;
    end if;
    next_body:=replace(original_body,piece.anchor,case piece.place
      when 'before' then E'/* FLOWME-EVENT-ROW-BEGIN */\n'||piece.addition||E'/* FLOWME-EVENT-ROW-END */\n'||piece.anchor
      else piece.anchor||E'\n/* FLOWME-EVENT-ROW-BEGIN */'||piece.addition||'/* FLOWME-EVENT-ROW-END */' end);
    if strpos(original_ddl,original_body)=0 then raise exception 'DDL % does not hold its body',piece.signature; end if;
    execute replace(original_ddl,original_body,next_body);
    select md5(replace(p.prosrc,E'\r','')) into original_body from pg_proc p where p.oid=fn;
    if piece.next_md5<>'FILL-AT-REHEARSAL' and original_body<>piece.next_md5 then
      raise exception 'VERIFY % got %',piece.signature,original_body;
    end if;
  end loop;
end;
$patch$;

commit;
