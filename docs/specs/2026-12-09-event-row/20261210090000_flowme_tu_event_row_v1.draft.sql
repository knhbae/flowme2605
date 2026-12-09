-- DRAFT · 적용 금지. 일정 줄 2단계 (12/9 사용자 승인 '오케이 ㄱ', 시안 ux-eval/core-row v3.3, DECISIONS-NOW 12/9).
-- 설계: docs/specs/2026-12-09-event-row/DESIGN.md. 운영 적용은 총괄이 백업과 md5(prosrc) 확인 뒤에 한다(이 파일은
-- supabase/migrations 밖에 둔다: 도구가 실수로 올리지 않게). 적용 전 단계: 리허설 DB에서 이 파일 → _verify → rollback → 다시
-- 이 파일 순서로 돌려 아래 next md5 네 개를 채운다(지금 값 'FILL-AT-REHEARSAL'은 적용을 막는다).
-- 로컬 계산값(12/9, 이 초안 본문 그대로·\r 제거): 리허설 결과가 같으면 FILL 자리에 그대로 넣는다.
--   tu_event_valid_v1 f8ceef5e41f848b348f058b8c3f93101   tu_task_kind_op_v1 c2364059ffbdea89f34e2a634865d14a
--   tu_operation_internal_v1 df04b02c… → 78ca01d20e92d3b6d681de600662b191
--   tu_alarm_summary_v1      dd58e0e5… → d5bc915e56702cfe5fe78dc8c2cd5532
-- 초안 본문을 고치면 이 값도 다시 계산한다(scratch nextmd5.cjs와 같은 방식: 표식 포함 본문의 md5).
--
-- 저장: tu_tasks_v1.ext.event. 새 칸·새 표·트리거·행 변환 없음. 기존 쓰기 함수는 ext를 쓰지 않거나 ||로 합치므로
-- (하는 중 ext.ongoing과 같은 경로) 일정을 모르는 옛 앱이 고쳐도 표시가 지워지지 않는다.
--   ext.event = {"v":1}                       하루(또는 시각 있는) 일정, 날짜 없으면 소제목
--   ext.event = {"v":1,"end":"2026-12-27"}    여러 날 일정: do_date가 시작, end가 끝(같은 날 금지, 최대 366일)
-- 끝냄 상태(status, done_on)는 바꾸지 않는다: 할 일을 일정으로 바꿔도 끝낸 기록은 남고, 되돌리면 그대로 돌아온다.
-- 진행 수·밀림·놓친 날 판정에서 일정을 빼는 것은 앱(DESIGN.md 4절)과 아래 4의 아침 요약 한 곳이다.
--
-- 바뀌는 것 (모두 flowme_private, 권한은 기존 그대로 막힘):
--   1. tu_event_valid_v1(jsonb)              new  ext.event 모양
--   2. tu_task_kind_op_v1(jsonb,jsonb)       new  task.kind: set {to:'event'|'task', end?} / undo {undoOf}
--   3. tu_operation_internal_v1(jsonb,jsonb) 표식 사이 한 갈래 추가 (기준 df04b02ca482f8f34a9e7a9aa4360e64, next15c 상태)
--   4. tu_alarm_summary_v1(uuid,date)        아침 요약 'overdue'에서 일정 제외 (기준 dd58e0e53aad55cfc37f7ebf010d3b0f)
-- 반복 일정(tu_repeats_v1.ext.event)은 2b로 나눈다: tu_dispatch_stage3 기준 6904f43bf34e4d7805321f6cddec379c에 같은 방식의
-- repeat.kind 갈래를 넣는다(DESIGN.md 3-2). 이 파일에는 없다.
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';

-- 0. 기준 지문: 새 함수는 아직 없어야 하고(또는 이 파일이 이미 만든 것), 고칠 두 함수는 next15c 본문이어야 한다.
do $guard$
declare r record; got text;
begin
  for r in select * from (values
      ('tu_event_valid_v1(jsonb,date)',null::text,'FILL-AT-REHEARSAL'),
      ('tu_task_kind_op_v1(jsonb,jsonb)',null::text,'FILL-AT-REHEARSAL'),
      ('tu_operation_internal_v1(jsonb,jsonb)','df04b02ca482f8f34a9e7a9aa4360e64','FILL-AT-REHEARSAL'),
      ('tu_alarm_summary_v1(uuid,date)','dd58e0e53aad55cfc37f7ebf010d3b0f','FILL-AT-REHEARSAL'),
      -- 읽기만: 새 함수가 부르는 도우미가 운영 것이어야 한다.
      ('tu_keys_internal_v1(jsonb,text[],text[])',null::text,null::text)
    ) v(signature,base_md5,applied_md5) loop
    select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if r.signature like 'tu_keys_internal_v1%' then
      if got is null then raise exception 'BASE_CHANGED helper missing %',r.signature; end if;
      continue;
    end if;
    -- 초안 막이: 지문이 비어 있으면 리허설 DB에서만 돈다(set flowme.event_row_rehearsal='on').
    if r.applied_md5='FILL-AT-REHEARSAL' and pg_catalog.current_setting('flowme.event_row_rehearsal',true) is distinct from 'on' then
      raise exception 'DRAFT: fill the applied md5 at rehearsal first (%)',r.signature;
    end if;
    if r.applied_md5='FILL-AT-REHEARSAL' then
      if got is distinct from r.base_md5 then raise exception 'REHEARSAL: start from the base (% got %)',r.signature,got; end if;
      continue;
    end if;
    if got is distinct from r.base_md5 and got is distinct from r.applied_md5 then
      raise exception 'BASE_CHANGED % expected % or % got %',r.signature,r.base_md5,r.applied_md5,got;
    end if;
  end loop;
  -- 기존 데이터 영향 0의 전제: 아직 일정 표시가 붙은 행이 없다.
  if to_regprocedure('flowme_private.tu_task_kind_op_v1(jsonb,jsonb)') is null
     and exists(select from flowme_private.tu_tasks_v1 t where t.ext ? 'event') then
    raise exception 'EVENT_ROWS_EXIST: ext.event is already on some task rows';
  end if;
end;
$guard$;

-- 1. ext.event 모양. 앱이 읽을 때도 같은 규칙(DESIGN.md 2절 readEvent, 3단계에서 만든다).
create or replace function flowme_private.tu_event_valid_v1(v jsonb, start_day date default null)
returns boolean language sql immutable security invoker set search_path=''
as $event$
  select pg_catalog.jsonb_typeof(v)='object'
    and v->'v'='1'::jsonb
    and v - array['v','end'] = '{}'::jsonb
    and (not v ? 'end' or (
      pg_catalog.jsonb_typeof(v->'end')='string' and (v->>'end') ~ '^\d{4}-\d{2}-\d{2}$'
      and start_day is not null and (v->>'end')::date > start_day and (v->>'end')::date <= start_day + 366))
$event$;
revoke all on function flowme_private.tu_event_valid_v1(jsonb,date) from public,anon,authenticated,service_role;

-- 2. task.kind. 계정·세대·영수증 멱등(같은 opId → 저장된 답)은 tu_apply_v1의 몫(task.ongoing과 같다).
--    set: {opId,kind:'task.kind',id,at,base,action:'set',to:'event'|'task'[,end]}
--    undo: {opId,kind:'task.kind',id,at,base,action:'undo',undoOf}
--    다른 기기가 base 뒤에 종류를 바꿨으면 kept-other. 하위 할 일도 일정이 될 수 있다(어디든 놓임). 이정표는 그대로 둔다.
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
     or (act='set' and op->>'to' not in ('event','task'))
     or (act='set' and op->>'to'='task' and op ? 'end')
     or (act='undo' and not flowme_private.tu_text_internal_v1(op->'undoOf',1,160)) then
    raise exception using errcode='TU001',message='shape';
  end if;
  select a.epoch into account_epoch from flowme_private.tu_accounts_v1 a
    where a.owner_id=actor and a.settings->>'ui_preview'='today-v4';
  if not found then raise exception using errcode='TU001',message='shape'; end if;
  select t.* into task from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=tid for update;
  if not found or task.deleted_at is not null then raise exception using errcode='TU001',message='missing'; end if;
  cur:=case when flowme_private.tu_event_valid_v1(task.ext->'event',task.do_date) then task.ext->'event' end;
  by_other:=(task.groups#>>'{kind,d}') is distinct from (mark->>'d')
    and coalesce((task.groups#>>'{kind,s}')::bigint > (op->>'base')::bigint,false);

  if act='set' then
    if op->>'to'='event' then
      if coalesce(task.own_values,'{}'::jsonb) ? 'milestone' then raise exception using errcode='TU001',message='shape'; end if;
      nxt:=pg_catalog.jsonb_build_object('v',1)
        ||case when op ? 'end' then pg_catalog.jsonb_build_object('end',op->'end') else '{}'::jsonb end;
      if not flowme_private.tu_event_valid_v1(nxt,task.do_date) or (op ? 'end' and task.do_unit<>'day') then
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

-- 3·4. 기존 두 함수에 표식 사이로만 더한다(20261207110000 alarm_wire와 같은 방식). 표식 사이를 지우면 원문 지문으로 돌아간다.
do $patch$
declare
  piece record; fn regprocedure; original_body text; original_ddl text; next_body text; anchor_pos integer;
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
      -- 일정은 밀리지 않는다: 'overdue' 수에서만 뺀다. live에서는 빼지 않으므로 오늘 일정은 total·첫 두 제목에 그대로 남는다.
      ('tu_alarm_summary_v1(uuid,date)',
       $anchor$    'overdue',(select count(*) from live where not (coalesce(own_values,'{}'::jsonb) ? 'milestone') and$anchor$,
       'after',
       $add$ not (ext ? 'event') and
$add$,
       'dd58e0e53aad55cfc37f7ebf010d3b0f','FILL-AT-REHEARSAL')
    ) v(signature,anchor,place,addition,base_md5,next_md5) loop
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
    -- 표식 사이만 더한다. 표식과 그 사이를 지우면 원문으로 돌아간다(rollback이 그렇게 한다).
    next_body:=replace(original_body,piece.anchor,case piece.place
      when 'before' then E'/* FLOWME-EVENT-ROW-BEGIN */\n'||piece.addition||E'/* FLOWME-EVENT-ROW-END */\n'||piece.anchor
      else piece.anchor||E'\n/* FLOWME-EVENT-ROW-BEGIN */'||piece.addition||'/* FLOWME-EVENT-ROW-END */' end);
    anchor_pos:=strpos(original_ddl,original_body);
    if anchor_pos=0 then raise exception 'DDL % does not hold its body',piece.signature; end if;
    execute replace(original_ddl,original_body,next_body);
    select md5(replace(p.prosrc,E'\r','')) into original_body from pg_proc p where p.oid=fn;
    if piece.next_md5<>'FILL-AT-REHEARSAL' and original_body<>piece.next_md5 then
      raise exception 'VERIFY % got %',piece.signature,original_body;
    end if;
  end loop;
end;
$patch$;

commit;
