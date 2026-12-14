-- Rollback of 20261215100000_flowme_tu_event_done_guard_v1: 표식(FLOWME-EVENT-DONE-BEGIN … END) 사이를 지워
-- tu_operation_internal_v1을 기준 지문(a61ae0bd…, event_row 뒤)으로 되돌린다. 행·표·권한은 바뀌지 않았으니 되돌릴 것도 없다.
-- 순서와 상관없이 안전하다: 앱은 일정 줄에 끝냄을 보내지 않는다(endsEvent). 되돌린 뒤에는 옛 상태(서버가 받음)로 돌아간다.
-- 백업 스키마 flowme_backup_20261215는 남긴다(지우려면 따로).
--   891f0b7d752fe152bd04600805bea44d → a61ae0bd8ba0d2d44e06d53396b07f4e
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $unpatch$
declare
  fn regprocedure:=to_regprocedure('flowme_private.tu_operation_internal_v1(jsonb,jsonb)');
  body text; ddl text; next_body text; b integer; e integer;
  marker_begin text:='/* FLOWME-EVENT-DONE-BEGIN */'; marker_end text:='/* FLOWME-EVENT-DONE-END */';
begin
  if fn is null then raise exception 'HOLD: tu_operation_internal_v1 missing'; end if;
  select replace(p.prosrc,E'\r',''),replace(pg_get_functiondef(p.oid),E'\r','') into strict body,ddl from pg_proc p where p.oid=fn;
  if md5(body)='a61ae0bd8ba0d2d44e06d53396b07f4e' then return; end if;  -- already back
  if md5(body)<>'891f0b7d752fe152bd04600805bea44d' then
    raise exception 'HOLD: tu_operation_internal_v1 is % (expected the applied md5): something changed it after 20261215100000',md5(body);
  end if;
  b:=strpos(body,marker_begin); e:=strpos(body,marker_end);
  if b=0 or e<b or strpos(substr(body,b+1),marker_begin)>0 then raise exception 'HOLD: markers not found once'; end if;
  next_body:=substr(body,1,b-1)||substr(body,e+length(marker_end)+1);
  if md5(next_body)<>'a61ae0bd8ba0d2d44e06d53396b07f4e' then raise exception 'HOLD: would not return to base (got %)',md5(next_body); end if;
  execute replace(ddl,body,next_body);
  select md5(replace(p.prosrc,E'\r','')) into body from pg_proc p where p.oid=fn;
  if body<>'a61ae0bd8ba0d2d44e06d53396b07f4e' then raise exception 'VERIFY got %',body; end if;
end;
$unpatch$;
commit;
