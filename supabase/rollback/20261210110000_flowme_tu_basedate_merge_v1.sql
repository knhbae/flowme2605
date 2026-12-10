-- 되돌리기: 20261210110000_flowme_tu_basedate_merge_v1 (기준 날 합치기).
-- 먼저 앱: 기준 날 쓰기 스위치(BASEDATE_WRITE)를 끈 빌드를 배포한다. 켜진 앱이 보낸 '이정표 → 일정' op는 이 뒤 'shape'로
-- 거절되고 저장 실패로 보인다(데이터는 그대로).
-- 하는 일: tu_task_kind_op_v1을 20261210100000 본문으로 되돌린다(48e995f714e80447f1537f1c0f36f102 → c5db1c560d4d143248cf95c42505235c). 옮기기가 기록한 줄
-- (tu_basedate_moved_v1) 가운데 아직 '기준' 표시가 있는 줄에서만 ext.event를 뺀다(seq를 새로 매겨 기기들이 다시 받는다). 적용 전부터 ext.event가 있던 줄과,
-- 쓰기 스위치가 켜진 뒤 받기로 생긴 기준 날은 그대로 둔다(isBaseDay 읽기 빌드는 둘 다 기준 날로 읽는다). own_values·status·
-- 날짜·kind_mark는 그대로다. 끝으로 목록 표를 지운다.
-- 멈춤: kind_op 지문이 둘 다 아님(다른 마이그레이션이 그 뒤 고침), kind_op은 적용 뒤인데 목록 표가 없음, 목록의 줄에
-- end가 있음(여러 날로 바뀐 기준 날: 빼면 끝 날이 사라진다; 손으로 정할 것). 계정 줄을 모두 잠근 뒤 다시 검사한다.
-- 순서: 일정 줄(20261210100000)까지 되돌릴 때는 이 파일을 먼저 돌린다.
begin;
set local search_path=pg_catalog;

do $guard$
declare got text; n bigint;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_task_kind_op_v1(jsonb,jsonb)');
  if got is null or got not in ('c5db1c560d4d143248cf95c42505235c','48e995f714e80447f1537f1c0f36f102') then
    raise exception 'HOLD: tu_task_kind_op_v1 expected 48e995f714e80447f1537f1c0f36f102 or c5db1c560d4d143248cf95c42505235c got %',got;
  end if;
  if to_regclass('flowme_private.tu_basedate_moved_v1') is null then
    if got='48e995f714e80447f1537f1c0f36f102' then raise exception 'HOLD: kind_op은 적용 뒤인데 옮긴 줄 목록(tu_basedate_moved_v1)이 없다'; end if;
    return;
  end if;
  select count(*) into n from flowme_private.tu_basedate_moved_v1 m join flowme_private.tu_tasks_v1 t on t.owner_id=m.owner_id and t.id=m.task_id
    where t.ext->'event' ? 'end';
  if n>0 then raise exception 'HOLD: 끝 날이 있는 기준 날 % 줄',n; end if;
end;
$guard$;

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

do $unmove$
declare acc record; moved bigint:=0; k bigint; n bigint;
begin
  if to_regclass('flowme_private.tu_basedate_moved_v1') is null then raise notice 'basedate rollback: nothing moved'; return; end if;
  -- 모든 계정 줄을 owner_id 순서로 잠근다(tu_apply와 같은 잠금). 그 뒤 문장은 새 스냅숏이라, 잠금을 기다리는 동안 커밋된
  -- 쓰기(예: 이정표에 마감)를 보고 아래 검사에서 멈춘다(Codex 14143f4d P1-2).
  perform 1 from flowme_private.tu_accounts_v1 a order by a.owner_id for update;
  select count(*) into n from flowme_private.tu_basedate_moved_v1 m join flowme_private.tu_tasks_v1 t on t.owner_id=m.owner_id and t.id=m.task_id
    where t.ext->'event' ? 'end';
  if n>0 then raise exception 'HOLD: 끝 날이 있는 기준 날 % 줄',n; end if;
  for acc in select a.owner_id, a.seq from flowme_private.tu_accounts_v1 a
      where exists(select 1 from flowme_private.tu_basedate_moved_v1 m join flowme_private.tu_tasks_v1 t on t.owner_id=m.owner_id and t.id=m.task_id
        where m.owner_id=a.owner_id and t.own_values ? 'milestone' and t.ext ? 'event')
      order by a.owner_id loop
    with todo as (
      select t.id, acc.seq + row_number() over (order by t.id collate "C") as s
      from flowme_private.tu_tasks_v1 t join flowme_private.tu_basedate_moved_v1 m on m.owner_id=t.owner_id and m.task_id=t.id
      where t.owner_id=acc.owner_id and t.own_values ? 'milestone' and t.ext ? 'event')
    update flowme_private.tu_tasks_v1 t set ext=t.ext-'event', seq=todo.s, updated_at=now()
      from todo where t.owner_id=acc.owner_id and t.id=todo.id;
    get diagnostics k = row_count;
    update flowme_private.tu_accounts_v1 a set seq=acc.seq+k, updated_at=now() where a.owner_id=acc.owner_id;
    moved:=moved+k;
  end loop;
  raise notice 'basedate rollback: % rows back to 이정표 only', moved;
end;
$unmove$;

do $verify$
declare got text; n bigint;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_task_kind_op_v1(jsonb,jsonb)');
  if got is distinct from 'c5db1c560d4d143248cf95c42505235c' then raise exception 'VERIFY tu_task_kind_op_v1 got %',got; end if;
  if to_regclass('flowme_private.tu_basedate_moved_v1') is not null then
    select count(*) into n from flowme_private.tu_basedate_moved_v1 m join flowme_private.tu_tasks_v1 t on t.owner_id=m.owner_id and t.id=m.task_id
      where t.own_values ? 'milestone' and t.ext ? 'event';
    if n>0 then raise exception 'VERIFY % moved rows still carry ext.event',n; end if;
  end if;
  select count(*) into n from flowme_private.tu_accounts_v1 a
    where a.seq < (select coalesce(max(t.seq),0) from flowme_private.tu_tasks_v1 t where t.owner_id=a.owner_id);
  if n>0 then raise exception 'VERIFY account seq behind its rows (% accounts)',n; end if;
end;
$verify$;

drop table if exists flowme_private.tu_basedate_moved_v1;

commit;
