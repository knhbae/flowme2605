-- Rollback of 20261210100000_flowme_tu_event_row_v1 (DRAFT · 적용 금지, 12/9). 일정 줄 서버 쪽을 next15 상태로 되돌린다.
-- 순서: 먼저 앱의 일정 쓰기 스위치(EVENT_ROW_WRITE)를 끈 빌드를 배포해 새 task.kind가 나가지 않게 한다. 대기열에 남은
-- task.kind는 이 rollback 뒤 'shape'로 거절된다(저장 실패로 보임, 데이터는 그대로).
-- 행은 고치지 않는다. 이미 쓰인 ext.event·groups.kind는 남는다: 옛 앱과 스위치 꺼진 앱은 그 줄을 할 일로 읽는다
-- (readEvent가 꺼져 있으면 null). 다시 적용하면 그대로 일정으로 돌아온다. 표시를 지우려면 따로 승인받은 데이터 변경이다.
--   tu_operation_internal_v1, tu_alarm_summary_v1: 표식(FLOWME-EVENT-ROW-BEGIN … END) 사이를 지워 기준 지문으로.
--   tu_task_kind_op_v1, tu_event_valid_v1: 지운다(다른 함수가 부르지 않는다: 3이 먼저 빠지므로).
-- md5 of prosrc (\r removed): after → base
--   tu_operation_internal_v1(jsonb,jsonb)  FILL-AT-REHEARSAL  →  df04b02ca482f8f34a9e7a9aa4360e64
--   tu_alarm_summary_v1(uuid,date)         FILL-AT-REHEARSAL  →  dd58e0e53aad55cfc37f7ebf010d3b0f
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';

do $unpatch$
declare
  piece record; fn regprocedure; body text; ddl text; next_body text; b integer; e integer;
  marker_begin text:='/* FLOWME-EVENT-ROW-BEGIN */'; marker_end text:='/* FLOWME-EVENT-ROW-END */';
begin
  for piece in select * from (values
      ('tu_operation_internal_v1(jsonb,jsonb)','before','df04b02ca482f8f34a9e7a9aa4360e64'),
      ('tu_alarm_summary_v1(uuid,date)','after','dd58e0e53aad55cfc37f7ebf010d3b0f')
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

drop function if exists flowme_private.tu_task_kind_op_v1(jsonb,jsonb);
drop function if exists flowme_private.tu_event_valid_v1(jsonb);

commit;
