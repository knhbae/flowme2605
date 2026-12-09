-- DRAFT · 적용 금지 (12/9). 일정 줄 2단계: 서버 쪽. 사용자 승인 12/9 '오케이 ㄱ' (시안 ux-eval/core-row v3.3 3절,
-- DECISIONS-NOW 12/9 일정 규칙). 설계: planning/20261117-talk/briefs/event-line-design-20261209.md.
-- 운영 적용은 총괄이 백업과 md5(prosrc) 확인 뒤에 한다. 이 파일은 리허설 전까지 스스로 멈춘다(아래 0, FILL-AT-REHEARSAL).
-- 같은 날 core-row 세션 초안(docs/specs/2026-12-09-event-row, 20261210090000)을 운영 구조와 대조해 고친 판이다. 차이:
--   a. ext.event 모양 검사가 do_date에 묶이지 않는다. 옛 앱이 여러 날 일정의 시작일을 끝 날 뒤로 옮겨도(task.move는
--      ext를 안 본다) 일정이 할 일로 바뀌어 읽히지 않는다. end가 시작보다 앞이거나 같으면 읽을 때 하루 일정으로 본다.
--      end의 범위(시작 뒤, 366일 안)는 쓸 때(task.kind)만 막는다.
--   b. next15 SQL 줄(알림 00·01·02 → item 6 → fix1 → repeat_stop)이 먼저 적용돼 있어야 한다. 그 줄이
--      tu_operation_internal_v2(시리즈 op 말고는 v1으로 넘김)를 더한다. 없으면 HOLD. 아침 요약(tu_alarm_summary_v1, 알림 줄
--      20261207120000이 만든다)은 없으면 건너뛴다(12/9 총괄 결정 '나': 일정 줄이 알림 승인에 묶이지 않게). 알림 줄이 나중에
--      들어오면 이 파일을 한 번 더 돌린다. 다른 함수는 이미 적용 지문이라 그대로이고 요약만 바뀐다.
--   c. 날짜 문자열은 pg_input_is_valid(text,'date')로 본다(PG 17, 운영 확인 12/9). '2026-02-30'에서 예외가 나지 않는다.
--   d. 적용 전 막이에 ext.kind_mark 표식이 없는지도 본다.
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
--   4. tu_alarm_summary_v1(uuid,date)        아침 요약: 일정은 할 일 수와 따로 'events'·'eventItems'로, 'overdue'에서 제외
--                                            (기준 dd58e0e53aad55cfc37f7ebf010d3b0f, 본문 통째 교체; 12/9 답 ①).
--                                            일정 판정은 tu_event_valid_v1(앱 readEvent와 같은 규칙), 끝 날은 날짜로 비교,
--                                            알리지 않는 시간에서 넘어온 일정은 'quietEvents'로 따로 (Codex FIX 8)
--   5. tu_apply_internal_v1(text,text,boolean) 표식 사이 한 갈래 (기준 fe00f0f1a61ec75f111b7f68f7830915 = 운영 12/9,
--                                            20261208150000 repeat_stop): task.kind가 든 여러 op 명령(할 일 → 일정 전환의
--                                            끝냄 풀기·마감 비우기·종류, 그 되돌리기)은 통째로 되거나 통째로 거절된다.
--                                            낡은 화면에서 바꿔 마감만 남거나 종류만 바뀌는 일이 없다 (Codex FIX 5).
--                                            이 지문은 next15 줄 전체(fix1·repeat_stop 포함)가 적용됐다는 확인도 겸한다 (FIX 7).
-- Codex 3차 (12/9 밤): 일정은 마감을 갖지 않는다 — 3의 같은 갈래에서 일정 행의 마감 정하기를 'shape'로 거절한다(빼기는
-- 받는다). 2의 일정으로 바꾸기는 이 화면이 본 뒤(base) 다른 기기가 마감·끝냄을 바꿨으면 'exists'로 거절한다(원칙 A·B).
-- 3차 로컬 리허설(12/9) 적용 지문: operation a61ae0bd8ba0d2d44e06d53396b07f4e, apply 6d4705165b9353664ad5d81115561b4a,
-- kind_op c5db1c560d4d143248cf95c42505235c, valid 782d6b91b4fa590963d2aedfb2e78094, summary f6b4267d7dbc8be4979d80501abfcdc7.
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
      -- 운영 12/9 = next15b 10단계 끝(20261208150000 repeat_stop). 디스패처 지문만으로는 fix1·repeat_stop이 빠진 상태를
      -- 가려낼 수 없어서 이 본문도 본다 (Codex FIX 7).
      ('tu_apply_internal_v1(text,text,boolean)','fe00f0f1a61ec75f111b7f68f7830915','FILL-AT-REHEARSAL'),
      -- 읽기만: next15 줄이 끝난 상태여야 한다(v2가 시리즈 밖 op를 v1으로 넘긴다).
      ('tu_operation_internal_v2(jsonb,jsonb)','b4a3b6efce159b007ae2c66178e773f4','b4a3b6efce159b007ae2c66178e773f4'),
      ('tu_task_ongoing_op_v1(jsonb,jsonb)','b6395a85f41e4d30080ce90fa4d802df','b6395a85f41e4d30080ce90fa4d802df')
    ) v(signature,base_md5,applied_md5) loop
    select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||r.signature);
    -- 아침 요약이 아직 없으면(알림 줄 전) 4절과 함께 건너뛴다.
    if r.signature='tu_alarm_summary_v1(uuid,date)' and got is null then continue; end if;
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
     and exists(select from flowme_private.tu_tasks_v1 t where t.ext ? 'event' or t.ext ? 'kind_mark')
     and not exists(select from flowme_private.tu_ops_v1 o where o.kind='task.kind') then
    raise exception 'EVENT_ROWS_EXIST: ext.event or ext.kind_mark is already on some task rows';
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
  -- 종류 표식은 ext.kind_mark({s,t,d})에 둔다. groups에 새 키를 넣으면 모든 앱의 행 검사(wire.ts groups)가 그 행을
  -- 거절해 동기화가 멈춘다(12/9 2a 로컬 화면 확인에서 찾음).
  by_other:=(task.ext#>>'{kind_mark,d}') is distinct from (mark->>'d')
    and coalesce((task.ext#>>'{kind_mark,s}')::bigint > (op->>'base')::bigint,false);
  -- 일정으로 바꿀 때는 이 화면이 본 뒤(base) 다른 기기가 마감이나 끝냄을 바꿨는지도 본다(Codex 3차 FIX 1, 원칙 B).
  -- 앱은 이 op를 전환 명령의 맨 앞에 두므로 같은 명령의 마감·끝냄 op보다 먼저 검사된다. 다르면 거절('exists'):
  -- 여러 op 명령이면 phase3_compound가 명령 전체를 같은 이유로 거절한다. 같은 값으로 바꾸는 noop은 그대로 둔다.
  if act='set' and op->>'to'='event' and cur is null and (
      ((task.groups#>>'{due,d}') is distinct from (mark->>'d') and coalesce((task.groups#>>'{due,s}')::bigint > (op->>'base')::bigint,false))
      or ((task.groups#>>'{done,d}') is distinct from (mark->>'d') and coalesce((task.groups#>>'{done,s}')::bigint > (op->>'base')::bigint,false))) then
    raise exception using errcode='TU001',message='exists';
  end if;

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
      ext=(case when nxt is null then t.ext-'event' else t.ext||pg_catalog.jsonb_build_object('event',nxt) end)
        ||pg_catalog.jsonb_build_object('kind_mark',mark),seq=n,updated_at=pg_catalog.now()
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
    ext=(case when coalesce(e->'before','null'::jsonb)='null'::jsonb then t.ext-'event'
      else t.ext||pg_catalog.jsonb_build_object('event',e->'before') end)||pg_catalog.jsonb_build_object('kind_mark',mark),
    seq=n,updated_at=pg_catalog.now()
    where t.owner_id=actor and t.id=tid;
  update flowme_private.tu_ops_v1 o set effect=o.effect||pg_catalog.jsonb_build_object('undone_by',op->>'opId')
    where o.owner_id=actor and o.op_id=receipt.op_id;
  return '{"result":"applied"}'::jsonb;
end;
$kind$;
revoke all on function flowme_private.tu_task_kind_op_v1(jsonb,jsonb) from public,anon,authenticated,service_role;

-- 3. 기존 함수에 표식 사이로만 더한다(20261207110000 alarm_wire와 같은 방식). 표식과 그 사이를 지우면 원문 지문으로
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
 -- 일정은 마감을 갖지 않는다(Codex 3차 FIX 2, 원칙 A). 마감 빼기(null)는 받는다.
 if op->>'kind'='task.set' and op->>'group'='due' and pg_catalog.jsonb_typeof(op#>'{value,due_date}')='string'
    and exists(select 1 from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=target_id
      and flowme_private.tu_event_valid_v1(t.ext->'event')) then
   raise exception using errcode='TU001',message='shape';
 end if;
$add$,
       'df04b02ca482f8f34a9e7a9aa4360e64','FILL-AT-REHEARSAL'),
      ('tu_apply_internal_v1(text,text,boolean)',
       $anchor$or exists(select 1 from jsonb_array_elements(command->'ops') q where q ? 'undoOf' and q->>'kind'<>'task.move'));$anchor$,
       'before',
       $add$-- 20261210100000 (일정 줄 2a, Codex FIX 5): 할 일 ↔ 일정 전환(끝냄 풀기·마감 비우기·종류)과 그 되돌리기는 통째로.
or exists(select 1 from jsonb_array_elements(command->'ops') q where q->>'kind'='task.kind')
$add$,
       'fe00f0f1a61ec75f111b7f68f7830915','FILL-AT-REHEARSAL')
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

-- 4. 아침 요약 (12/9 답 ①): 일정은 할 일 수에 넣지 않고 따로 말한다('일정 2개: 15:00 리허설 …'). 바뀌는 곳이 셋이라 표식
-- 대신 본문을 통째로 바꾼다. 0이 기준 지문(dd58e0e…, 20261207120000 원문)이나 적용 뒤 지문인지 이미 봤다. 일정이 없는
-- 날은 예전과 같은 값을 돌려준다. rollback은 20261207120000 원문 본문으로 되돌린다.
do $summary_body$
begin
  -- 12/9 총괄 결정 '나': 아침 요약은 알림 줄(20261207120000)이 만든다. 없으면 건너뛴다(알림 줄이 들어온 뒤 다시 돌리면 이것만 바뀐다).
  if pg_catalog.to_regprocedure('flowme_private.tu_alarm_summary_v1(uuid,date)') is null then return; end if;
  execute $ddl$create or replace function flowme_private.tu_alarm_summary_v1(actor uuid, today date)
returns jsonb language sql stable security invoker set search_path = '' as $body$
  with live as materialized (
    -- 일정 판정은 앱 readEvent와 같은 규칙(tu_event_valid_v1): {"v":2} 같은 모르는 모양은 할 일이다 (Codex FIX 8).
    select t.*,p.title as parent_title,flowme_private.tu_event_valid_v1(t.ext->'event') as is_event
    from flowme_private.tu_tasks_v1 t
    left join flowme_private.tu_tasks_v1 p on p.owner_id=t.owner_id and p.id=t.parent_id
    where t.owner_id=actor and t.deleted_at is null and t.status='open'
      and (t.parent_id is null or (t.do_unit<>'none' and t.do_date is not null))
      and (t.repeat_from->>'migration_series') is distinct from t.id
      and flowme_private.tu_alarm_folder_live_v1(actor,t.folder_id)
      and flowme_private.tu_alarm_parents_live_v1(actor,t.id,t.parent_id)
  ), todays as materialized (
    select 'task'::text as item_kind,id,title,do_unit,do_date,do_time,due_date,sort_key,parent_title,false as is_event from live
    where not is_event and ((do_unit='day' and do_date=today) or due_date=today)
    union all
    select 'repeat',r.series_id,r.title,'day',r.round_day,r.start_time,null::date,''::text,null::text,false
    from flowme_private.tu_alarm_rounds_v1(actor,today,today) r
    join flowme_private.tu_repeats_v1 s on s.owner_id=actor and s.id=r.series_id
    where flowme_private.tu_alarm_folder_live_v1(actor,s.folder_id)
    union all
    -- 일정 (event-row 2a): 오늘의 일정, 여러 날 일정은 오늘을 지나는 것까지. 할 일 수와 따로 센다('events').
    select 'task',id,title,do_unit,do_date,do_time,null::date,sort_key,parent_title,true from live
    -- 끝 날은 날짜로 비교한다. is_event가 참이면 end는 있는 날짜다(tu_event_valid_v1이 pg_input_is_valid로 봤다).
    where is_event and do_unit='day' and do_date is not null and (do_date=today or (do_date<today
      and case when ext->'event' ? 'end' then (ext->'event'->>'end')::date end>=today))
  ), tasks as materialized (select * from todays where not is_event
  ), events as materialized (select * from todays where is_event
  ), suppressed as (
    select distinct l.kind,l.item_key,l.round_day,l.start_min
    from flowme_private.tu_alarm_log_v1 l where l.owner_id=actor and l.carry_day=today and l.state='quiet'
  ), carry as materialized (
    select s.*, item.title, exists(select from todays t where t.item_kind=s.kind and t.id=s.item_key
      and (s.kind='task' or t.do_date=s.round_day)) as already_counted,
      -- 알리지 않는 시간에 울릴 뻔한 시각 일정: 다음 아침에 할 일로 세지 않고 따로 센다 (Codex FIX 8).
      s.kind='task' and exists(select from flowme_private.tu_tasks_v1 e where e.owner_id=actor and e.id=s.item_key
        and flowme_private.tu_event_valid_v1(e.ext->'event')) as is_event
    from suppressed s
    cross join lateral flowme_private.tu_alarm_items_v1(actor,s.round_day,s.round_day,
      time '00:00'+s.start_min*interval '1 minute') item
    where item.kind=s.kind and item.item_key=s.item_key and not item.item_off
  ), first_due as (select * from tasks where due_date=today order by do_time nulls last,sort_key,id limit 1),
  first_timed as (select * from tasks where do_unit='day' and do_date=today and do_time is not null
                  order by do_time,sort_key,item_kind,id limit 1),
  first_two as (select * from tasks order by do_time nulls last,sort_key,item_kind,id limit 2),
  first_events as (select * from events order by do_time nulls last,sort_key,id limit 2)
  -- 'total'은 오늘 보이는 것 전부(일정 포함)다: 아침 알림을 보낼지 정하는 tu_alarm_due_v1이 이 값을 본다. 문구는 할 일을
  -- total-events로 센다. 일정이 없는 날은 예전과 같은 값을 돌려준다('events' 키 없음).
  select jsonb_build_object(
    'total',(select count(*) from todays),'due',(select count(*) from tasks where due_date=today),
    'overdue',(select count(*) from live where not (coalesce(own_values,'{}'::jsonb) ? 'milestone') and not is_event and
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
  || case when exists(select from events) then jsonb_build_object('events',(select count(*) from events),
    'eventItems',(select jsonb_agg(jsonb_build_object('time',to_char(do_time,'HH24:MI'),'title',title)
      order by do_time nulls last,sort_key,id) from first_events)) else '{}'::jsonb end
  -- quietExtra 가운데 일정인 것(그 수만큼 문구가 '일정'으로 말한다). 없으면 키도 없다.
  || case when exists(select from carry where is_event and not already_counted) then jsonb_build_object('quietEvents',
    (select count(*) from carry where is_event and not already_counted)) else '{}'::jsonb end
$body$$ddl$;
end;
$summary_body$;

do $summary$
declare got text; want text:='FILL-AT-REHEARSAL';
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p
    where p.oid=to_regprocedure('flowme_private.tu_alarm_summary_v1(uuid,date)');
  if got is null then return; end if;  -- 요약이 없으면(알림 줄 전) 볼 것이 없다
  if want<>'FILL-AT-REHEARSAL' and got<>want then raise exception 'VERIFY tu_alarm_summary_v1 got %',got; end if;
end;
$summary$;

commit;
