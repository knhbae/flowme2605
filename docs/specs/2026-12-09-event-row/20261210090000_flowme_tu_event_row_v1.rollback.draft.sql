-- DRAFT · 적용 금지. 20261210090000_flowme_tu_event_row_v1 되돌리기.
-- 순서: 표식 사이를 지워 두 함수를 원문 지문으로 되돌린 뒤 새 함수 둘을 지운다. 데이터는 건드리지 않는다:
-- 이미 붙은 ext.event가 있으면 멈춘다(지우면 사용자가 일정으로 바꾼 줄이 할 일로 돌아간다. 그 판단은 총괄·사용자 몫).
-- 일정이 남아 있어도 되돌려야 하면: 먼저 백업 뒤 아래 0의 검사를 주석 처리하고 돌린다. 그러면 ext.event는 남고
-- 옛 앱은 그 표시를 모르므로 그 줄은 할 일로 보인다(데이터 손실은 없음, 다시 적용하면 일정으로 돌아온다).
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';

do $guard$
begin
  if exists(select from flowme_private.tu_tasks_v1 t where t.ext ? 'event') then
    raise exception 'EVENT_ROWS_EXIST: % rows carry ext.event; decide before rolling back',
      (select count(*) from flowme_private.tu_tasks_v1 t where t.ext ? 'event');
  end if;
end;
$guard$;

do $unpatch$
declare
  piece record; fn regprocedure; cur_body text; cur_ddl text; prev_body text; b integer; e integer;
  begin_mark constant text:='/* FLOWME-EVENT-ROW-BEGIN */'; end_mark constant text:='/* FLOWME-EVENT-ROW-END */';
begin
  for piece in select * from (values
      ('tu_operation_internal_v1(jsonb,jsonb)','df04b02ca482f8f34a9e7a9aa4360e64','FILL-AT-REHEARSAL',true),
      ('tu_alarm_summary_v1(uuid,date)','dd58e0e53aad55cfc37f7ebf010d3b0f','FILL-AT-REHEARSAL',false)
    ) v(signature,base_md5,applied_md5,end_newline) loop
    fn:=to_regprocedure('flowme_private.'||piece.signature);
    select replace(p.prosrc,E'\r',''),replace(pg_get_functiondef(p.oid),E'\r','') into strict cur_body,cur_ddl
      from pg_proc p where p.oid=fn;
    if md5(cur_body)=piece.base_md5 then continue; end if;
    if piece.applied_md5<>'FILL-AT-REHEARSAL' and md5(cur_body)<>piece.applied_md5 then
      raise exception 'BASE_CHANGED % expected % got %',piece.signature,piece.applied_md5,md5(cur_body);
    end if;
    b:=strpos(cur_body,begin_mark); e:=strpos(cur_body,end_mark);
    if b=0 or e<b then raise exception 'MARKERS % not found',piece.signature; end if;
    -- 'before' 조각은 END 표식 뒤 줄바꿈까지, 'after' 조각은 BEGIN 앞 줄바꿈까지가 더한 부분이다.
    if piece.end_newline then
      prev_body:=substr(cur_body,1,b-1)||substr(cur_body,e+length(end_mark)+1);
    else
      prev_body:=substr(cur_body,1,b-2)||substr(cur_body,e+length(end_mark));
    end if;
    if md5(prev_body)<>piece.base_md5 then
      raise exception 'UNPATCH % gives % not %',piece.signature,md5(prev_body),piece.base_md5;
    end if;
    execute replace(cur_ddl,cur_body,prev_body);
  end loop;
end;
$unpatch$;

drop function if exists flowme_private.tu_task_kind_op_v1(jsonb,jsonb);
drop function if exists flowme_private.tu_event_valid_v1(jsonb,date);

do $verify$
begin
  if md5((select replace(prosrc,E'\r','') from pg_proc where oid='flowme_private.tu_operation_internal_v1(jsonb,jsonb)'::regprocedure))
       <>'df04b02ca482f8f34a9e7a9aa4360e64'
     or md5((select replace(prosrc,E'\r','') from pg_proc where oid='flowme_private.tu_alarm_summary_v1(uuid,date)'::regprocedure))
       <>'dd58e0e53aad55cfc37f7ebf010d3b0f' then
    raise exception 'ROLLBACK_VERIFY';
  end if;
end;
$verify$;

commit;
