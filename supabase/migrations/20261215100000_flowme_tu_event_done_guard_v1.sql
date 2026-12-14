-- 일정은 끝냄·진행률을 갖지 않는다 (event-fix 20261215, Codex event-write 리뷰 P1 "an 일정 never holds done/percent/마감").
-- 지금(20261210100000 event_row)은 일정 줄에 마감 쓰기만 막는다. 다른 기기가 아직 그 줄을 할 일로 보고(전환을 받기 전)
-- 끝냄을 보내면 서버가 받아서 일정이 done·100%로 저장되고, 그 기기의 '끝낸 일'에 체크가 생긴다(Codex 재현).
-- 고침: tu_operation_internal_v1에 표식(FLOWME-EVENT-DONE-BEGIN … END) 사이로 거절 하나를 더한다. 앱의 같은 규칙:
-- lib/flow/task-unit/model/conflict.ts eventDoneRefused, 기기 쪽 막이: model/event-read.ts endsEvent.
--   task.set done: 일정 줄(tu_event_valid_v1, 기준 날 milestone 제외)이면 {status:'open', percent:0, done_on:null}만 받는다.
--     (할 일 → 일정 전환이 같은 명령에서 보내는 끝냄 풀기가 바로 이 값이다. 전환 op가 먼저 적용되므로 그때 줄은 이미 일정.)
--   record.put: 일정 줄이면 end='open'만 받는다(앱 endsEvent와 같다: 기록은 진행률·끝냄을 움직인다).
--   그 밖은 'shape'(앱에는 저장 실패로 보이고 그 기기의 사본은 서버 행으로 돌아간다). 기준 날은 지금 규칙 그대로다.
-- 행은 고치지 않는다. 표·트리거·권한 변화 없음. 이미 done으로 저장된 일정(옛 앱)은 그대로 두고, 화면이 일정으로 읽는다
-- (끝낸 일 목록에서 뺀다, 앱 쪽 고침). 다시 열기(open)는 받는다.
-- md5 of prosrc (\r removed):
--   tu_operation_internal_v1(jsonb,jsonb)  a61ae0bd8ba0d2d44e06d53396b07f4e (운영 12/15 읽기 확인, event_row 뒤)
--                                       →  891f0b7d752fe152bd04600805bea44d
--   읽기만(변하지 않아야 함): tu_event_valid_v1(jsonb) 782d6b91b4fa590963d2aedfb2e78094
-- 순서: 0 지문 확인 → 1 함수 정의 백업(flowme_backup_20261215.fn_defs) → 2 표식 사이로 더하기 → 3 확인.
-- 다시 돌리면: 0이 적용 지문을 보고 2를 건너뛴다(그대로). rollback: supabase/rollback/20261215100000_….sql (표식 사이를 지워 기준 지문으로).
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';

-- 0. 바꾸기 전 지문.
do $guard$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p
    where p.oid=to_regprocedure('flowme_private.tu_operation_internal_v1(jsonb,jsonb)');
  if got is distinct from 'a61ae0bd8ba0d2d44e06d53396b07f4e' and got is distinct from '891f0b7d752fe152bd04600805bea44d' then
    raise exception 'HOLD: tu_operation_internal_v1 is % (expected a61ae0bd… or the applied md5)',coalesce(got,'absent');
  end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_event_valid_v1(jsonb)');
  if got is distinct from '782d6b91b4fa590963d2aedfb2e78094' then
    raise exception 'HOLD: tu_event_valid_v1 is % (apply 20261210100000 first)',coalesce(got,'absent');
  end if;
end;
$guard$;

-- 1. 백업: 바꾸기 전 정의(이미 있으면 처음 것을 둔다).
create schema if not exists flowme_backup_20261215;
revoke all on schema flowme_backup_20261215 from public,anon,authenticated;
create table if not exists flowme_backup_20261215.fn_defs(signature text primary key,md5 text not null,def text not null,
  saved_at timestamptz not null default pg_catalog.now());
revoke all on flowme_backup_20261215.fn_defs from public,anon,authenticated;
insert into flowme_backup_20261215.fn_defs(signature,md5,def)
  select 'tu_operation_internal_v1(jsonb,jsonb)',md5(replace(p.prosrc,E'\r','')),pg_get_functiondef(p.oid)
  from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_operation_internal_v1(jsonb,jsonb)')
    and md5(replace(p.prosrc,E'\r',''))='a61ae0bd8ba0d2d44e06d53396b07f4e'
  on conflict (signature) do nothing;

-- 2. 표식 사이로 더한다(20261210100000과 같은 방식: 앵커 앞에 끼우고 rollback이 표식 사이를 지운다).
do $patch$
declare
  fn regprocedure:=to_regprocedure('flowme_private.tu_operation_internal_v1(jsonb,jsonb)');
  original_body text; original_ddl text; next_body text; anchor_pos integer;
  anchor text:=$anchor$ if op->>'kind'='task.ongoing' then$anchor$;
  addition text:=$add$ -- 일정은 끝냄·진행률도 갖지 않는다(event-fix 20261215). 끝냄 풀기(open·0·없음)와 기록의 다시 열기만 받는다.
 -- 기준 날(milestone)은 제 규칙대로 둔다.
 if ((op->>'kind'='task.set' and op->>'group'='done' and (coalesce(op#>>'{value,status}','')<>'open'
        or coalesce(op#>>'{value,percent}','0')<>'0' or pg_catalog.jsonb_typeof(op#>'{value,done_on}') is distinct from 'null'))
     or (op->>'kind'='record.put' and coalesce(op->>'end','')<>'open'))
    and exists(select 1 from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=target_id
      and flowme_private.tu_event_valid_v1(t.ext->'event') and not (coalesce(t.own_values,'{}'::jsonb) ? 'milestone')) then
   raise exception using errcode='TU001',message='shape';
 end if;
$add$;
begin
  select replace(p.prosrc,E'\r',''),replace(pg_get_functiondef(p.oid),E'\r','') into strict original_body,original_ddl
    from pg_proc p where p.oid=fn;
  if md5(original_body)='891f0b7d752fe152bd04600805bea44d' then return; end if;
  if md5(original_body)<>'a61ae0bd8ba0d2d44e06d53396b07f4e' then raise exception 'BASE_CHANGED got %',md5(original_body); end if;
  anchor_pos:=strpos(original_body,anchor);
  if anchor_pos=0 or strpos(substr(original_body,anchor_pos+1),anchor)>0 then raise exception 'ANCHOR not found once'; end if;
  next_body:=replace(original_body,anchor,E'/* FLOWME-EVENT-DONE-BEGIN */\n'||addition||E'/* FLOWME-EVENT-DONE-END */\n'||anchor);
  if md5(next_body)<>'891f0b7d752fe152bd04600805bea44d' then raise exception 'NEXT md5 % (expected 891f0b7d752fe152bd04600805bea44d)',md5(next_body); end if;
  if strpos(original_ddl,original_body)=0 then raise exception 'DDL does not hold its body'; end if;
  execute replace(original_ddl,original_body,next_body);
end;
$patch$;

-- 3. 확인.
do $verify$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p
    where p.oid=to_regprocedure('flowme_private.tu_operation_internal_v1(jsonb,jsonb)');
  if got is distinct from '891f0b7d752fe152bd04600805bea44d' then raise exception 'VERIFY got %',got; end if;
end;
$verify$;
commit;
