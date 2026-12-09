-- 기준 날 합치기 (12/9 밤 사용자 확정, 폴더 질문 2: FOLDER-FLOW-GAPS-v1.md, DECISIONS-NOW.md 12/10 확인 4건).
-- 설계: planning/20261117-talk/BASEDATE-MERGE-v1.md. 이정표를 일정 줄로 옮기고 '기준' 표시를 단다.
-- 운영 적용은 총괄이 백업과 md5(prosrc) 확인 뒤에 한다. 순서: 20261210100000(일정 줄) → 이 파일.
--
-- 저장 (새 칸·트리거 없음; 표는 되돌리기용 목록 하나):
--   기준 날 = own_values.milestone = true 이고 ext.event = {"v":1} 인 줄. '기준' 표시는 이미 있는 own_values.milestone을
--   그대로 쓴다. 그래서 v1.4 날짜 연결(base·due_base), 시리즈(tu_anchor_series_v1), 통째 규칙(touchesDateLink,
--   20261204100000 phase3), 아침 요약·밀린 일에서 빼기가 하나도 바뀌지 않는다.
--   기준 날은 하루짜리다(end 없음). 일정이라 마감이 없다(20261210100000이 일정 줄의 마감 정하기를 거절한다).
--
-- 바뀌는 것:
--   1. tu_task_kind_op_v1(jsonb,jsonb)  본문 통째 (기준 c5db1c560d4d143248cf95c42505235c → 48e995f714e80447f1537f1c0f36f102)
--        이정표를 일정으로: 받는다(end 없이만). 기준 표시가 있는 줄을 할 일로: 'shape'.
--        (가져오기·붙여 넣기로 새 기준 날을 만드는 앱이 쓰기 스위치를 켜면 이 op를 같은 명령에 붙인다.)
--   2. 표 flowme_private.tu_basedate_moved_v1(owner_id, task_id): 이 파일이 옮긴 줄 목록. 되돌리기만 읽고, 되돌리기가 지운다.
--   3. 행: own_values.milestone 이고 ext.event가 없는 tu_tasks_v1 줄(휴지통 포함)에 ext.event = {"v":1}.
--        모든 계정 줄을 잠근 뒤 0단계 검사를 한 번 더 한다(검사와 변환 사이에 끼어든 쓰기를 막음).
--        계정마다 seq를 새로 매겨 모든 기기가 다시 받는다(tu_accounts_v1.seq를 그만큼 올림).
--        status·날짜·own_values·groups는 그대로. kind_mark도 안 단다.
-- 멈춤(0단계, 하나라도 맞지 않으면 아무것도 안 바뀜):
--   일정 줄 SQL 적용 지문(valid·operation·apply), kind_op이 기준이나 적용 뒤 지문,
--   이정표 줄에 마감이 있음(일정은 마감이 없다; 지우지 않고 멈춘다), ext.event 모양이 틀림, end가 있음,
--   milestone 값이 true가 아님, 반복(tu_repeats_v1)에 milestone이 있음.
-- 다시 돌리면 아무것도 안 바뀐다. 되돌리기: supabase/rollback/20261210110000_flowme_tu_basedate_merge_v1.sql.
begin;
set local search_path=pg_catalog;

do $guard$
declare got text; n bigint; fpr record;
begin
  for fpr in select s.sig, s.want, (select md5(replace(p.prosrc,E'\r','')) from pg_proc p where p.oid=to_regprocedure('flowme_private.'||s.sig)) as md5 from (values
      ('tu_event_valid_v1(jsonb)','782d6b91b4fa590963d2aedfb2e78094'),
      ('tu_operation_internal_v1(jsonb,jsonb)','a61ae0bd8ba0d2d44e06d53396b07f4e'),
      ('tu_apply_internal_v1(text,text,boolean)','6d4705165b9353664ad5d81115561b4a')) s(sig,want) loop
    if fpr.md5 is distinct from fpr.want then
      raise exception 'HOLD: 20261210100000(일정 줄)이 먼저 적용돼 있어야 한다: % expected % got %',fpr.sig,fpr.want,fpr.md5;
    end if;
  end loop;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_task_kind_op_v1(jsonb,jsonb)');
  if got is null or got not in ('c5db1c560d4d143248cf95c42505235c','48e995f714e80447f1537f1c0f36f102') then
    raise exception 'HOLD: tu_task_kind_op_v1 expected c5db1c560d4d143248cf95c42505235c or 48e995f714e80447f1537f1c0f36f102 got %',got;
  end if;
  select count(*) into n from flowme_private.tu_tasks_v1 t where t.own_values ? 'milestone' and t.due_date is not null;
  if n>0 then raise exception 'HOLD: 마감이 있는 이정표 % 줄 (일정은 마감이 없다; 먼저 정할 것)',n; end if;
  select count(*) into n from flowme_private.tu_tasks_v1 t where t.own_values ? 'milestone' and t.own_values->'milestone' is distinct from 'true'::jsonb;
  if n>0 then raise exception 'HOLD: milestone 값이 true가 아닌 줄 %',n; end if;
  select count(*) into n from flowme_private.tu_tasks_v1 t where t.own_values ? 'milestone' and t.ext ? 'event'
    and (not flowme_private.tu_event_valid_v1(t.ext->'event') or t.ext->'event' ? 'end');
  if n>0 then raise exception 'HOLD: 이정표 줄의 ext.event 모양이 틀리거나 end가 있다 %',n; end if;
  select count(*) into n from flowme_private.tu_repeats_v1 r where coalesce(r.own_values,'{}'::jsonb) ? 'milestone';
  if n>0 then raise exception 'HOLD: 반복에 milestone %',n; end if;
end;
$guard$;

-- 1. task.kind: 이정표도 일정 줄로 (end 없이), 기준 줄은 할 일로 안 돌린다.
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
      -- 기준 날(12/10): 이정표도 일정 줄이 된다. 기준 날은 하루짜리라 end는 받지 않는다.
      if coalesce(task.own_values,'{}'::jsonb) ? 'milestone' and op ? 'end' then raise exception using errcode='TU001',message='shape'; end if;
      nxt:=pg_catalog.jsonb_build_object('v',1)
        ||case when op ? 'end' then pg_catalog.jsonb_build_object('end',op->'end') else '{}'::jsonb end;
      if not flowme_private.tu_event_valid_v1(nxt)
         or (op ? 'end' and (task.do_unit<>'day' or task.do_date is null
             or (op->>'end')::date<=task.do_date or (op->>'end')::date>task.do_date+366)) then
        raise exception using errcode='TU001',message='date';
      end if;
    end if;
    -- 기준 날(12/10): 기준 표시가 있는 줄은 할 일로 돌리지 않는다(날짜 연결과 시리즈가 걸려 있다).
    if op->>'to'='task' and coalesce(task.own_values,'{}'::jsonb) ? 'milestone' then raise exception using errcode='TU001',message='shape'; end if;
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

-- 2. 옮긴 줄 목록. 되돌리기는 이 목록의 줄만 되돌린다(적용 전부터 ext.event가 있던 줄은 그대로; Codex 14143f4d P1-1).
create table if not exists flowme_private.tu_basedate_moved_v1 (
  owner_id uuid not null,
  task_id text not null,
  moved_at timestamptz not null default now(),
  primary key (owner_id, task_id)
);
alter table flowme_private.tu_basedate_moved_v1 enable row level security;
revoke all on flowme_private.tu_basedate_moved_v1 from public,anon,authenticated,service_role;

-- 3. 행 옮기기. 계정 줄을 모두 잠근 뒤 0단계 검사를 다시 하고, seq를 계정마다 이어서 매긴다.
do $move$
declare acc record; moved bigint:=0; k bigint; n bigint;
begin
  -- 모든 계정 줄을 owner_id 순서로 잠근다(tu_apply와 같은 잠금). 그 뒤 문장은 새 스냅숏이라, 잠금을 기다리는 동안 커밋된
  -- 쓰기(예: 이정표에 마감)를 보고 아래 검사에서 멈춘다(Codex 14143f4d P1-2).
  perform 1 from flowme_private.tu_accounts_v1 a order by a.owner_id for update;
  select count(*) into n from flowme_private.tu_tasks_v1 t where t.own_values ? 'milestone' and t.due_date is not null;
  if n>0 then raise exception 'HOLD: 마감이 있는 이정표 % 줄 (일정은 마감이 없다; 먼저 정할 것)',n; end if;
  select count(*) into n from flowme_private.tu_tasks_v1 t where t.own_values ? 'milestone' and t.own_values->'milestone' is distinct from 'true'::jsonb;
  if n>0 then raise exception 'HOLD: milestone 값이 true가 아닌 줄 %',n; end if;
  select count(*) into n from flowme_private.tu_tasks_v1 t where t.own_values ? 'milestone' and t.ext ? 'event'
    and (not flowme_private.tu_event_valid_v1(t.ext->'event') or t.ext->'event' ? 'end');
  if n>0 then raise exception 'HOLD: 이정표 줄의 ext.event 모양이 틀리거나 end가 있다 %',n; end if;
  select count(*) into n from flowme_private.tu_repeats_v1 r where coalesce(r.own_values,'{}'::jsonb) ? 'milestone';
  if n>0 then raise exception 'HOLD: 반복에 milestone %',n; end if;
  for acc in select a.owner_id, a.seq from flowme_private.tu_accounts_v1 a
      where exists(select 1 from flowme_private.tu_tasks_v1 t where t.owner_id=a.owner_id and t.own_values ? 'milestone' and not (t.ext ? 'event'))
      order by a.owner_id loop
    with todo as (
      select t.id, acc.seq + row_number() over (order by t.id collate "C") as s
      from flowme_private.tu_tasks_v1 t
      where t.owner_id=acc.owner_id and t.own_values ? 'milestone' and not (t.ext ? 'event')),
    done as (
      update flowme_private.tu_tasks_v1 t set ext=t.ext||'{"event":{"v":1}}'::jsonb, seq=todo.s, updated_at=now()
        from todo where t.owner_id=acc.owner_id and t.id=todo.id returning t.id),
    ins as (insert into flowme_private.tu_basedate_moved_v1(owner_id,task_id) select acc.owner_id, done.id from done
      on conflict (owner_id,task_id) do nothing)
    select count(*) into k from done;
    update flowme_private.tu_accounts_v1 a set seq=acc.seq+k, updated_at=now() where a.owner_id=acc.owner_id;
    moved:=moved+k;
  end loop;
  raise notice 'basedate: moved % 이정표 rows', moved;
end;
$move$;

-- 4. 확인.
do $verify$
declare got text; n bigint;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_task_kind_op_v1(jsonb,jsonb)');
  if got is distinct from '48e995f714e80447f1537f1c0f36f102' then raise exception 'VERIFY tu_task_kind_op_v1 got %',got; end if;
  select count(*) into n from flowme_private.tu_tasks_v1 t where t.own_values ? 'milestone'
    and not (t.ext ? 'event' and flowme_private.tu_event_valid_v1(t.ext->'event') and not (t.ext->'event' ? 'end'));
  if n>0 then raise exception 'VERIFY % 이정표 rows not moved',n; end if;
  select count(*) into n from flowme_private.tu_basedate_moved_v1 m where not exists(select 1 from flowme_private.tu_tasks_v1 t
    where t.owner_id=m.owner_id and t.id=m.task_id and t.own_values ? 'milestone' and t.ext ? 'event');
  if n>0 then raise exception 'VERIFY % 옮긴 줄 목록이 줄과 맞지 않음',n; end if;
  select count(*) into n from flowme_private.tu_accounts_v1 a
    where a.seq < (select coalesce(max(t.seq),0) from flowme_private.tu_tasks_v1 t where t.owner_id=a.owner_id);
  if n>0 then raise exception 'VERIFY account seq behind its rows (% accounts)',n; end if;
end;
$verify$;

commit;
