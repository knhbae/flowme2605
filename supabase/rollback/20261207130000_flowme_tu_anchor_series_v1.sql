-- Rollback of 20261207130000_flowme_tu_anchor_series_v1, only for an install that never wrote a series (FLOW-A2-SPEC 3-4 '쓰기를 열기 전 빈 표일 때만
-- 걷어낸다'). Order (Codex r2 #4, #8):
--   1. Read the series count (the _verify file's last line). Any row, deleted ones included: stop, do not roll back. Keep
--      FLOWME_TU_SERIES_WRITE, FLOWME_TU_SERIES_READ, FLOWME_TU_MIN_READ=4 and every v2 function, and stop new series with an
--      app built with ANCHOR_SERIES_WRITE=false (r3 rule 3: closing the write switch would hold every save queued behind a
--      series op; an app reading v1 would move its cursor past the series rows).
--   2. No row: set FLOWME_TU_SERIES_WRITE off, read the count again, then FLOWME_TU_SERIES_READ off and FLOWME_TU_MIN_READ
--      back to 3 and redeploy, so no app calls a v2 RPC.
--   3. Run this file. It stops (HOLD) with nothing changed if a row came in meanwhile.
-- Empty: drops the v2 functions, the public v2 RPCs, the series op and the table, and puts tu_account_clear_v1 back as it
-- was before this migration (Codex r1 FIX 9: the alarm bundle's body when alarm 03 is applied, dc133fcfb20ccf9932efb49178136188; the base body
-- otherwise, 2d59b4fad4cf3330c85e4b3e1646c485).
-- r3 rule 4 (Codex r2 #8, alarm r3): READ COMMITTED is pinned at BEGIN (under REPEATABLE READ the count could miss a first
-- row committed while the lock was awaited). The table is locked (ACCESS EXCLUSIVE, held to commit) before anything reads
-- it, its existence included; its rows are counted only under that lock, and counted again before the drop.
-- A writer that holds the table longer than lock_timeout makes this stop with nothing changed: run it again.
begin isolation level read committed;
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $hold$
declare n bigint;
begin
  begin
    lock table flowme_private.tu_anchor_series_v1 in access exclusive mode;
  exception when undefined_table then return;
  end;
  select count(*) into n from flowme_private.tu_anchor_series_v1;
  if n>0 then
    raise exception 'HOLD: tu_anchor_series_v1 holds % rows; nothing changed. Do not roll back: keep every series switch, MIN_READ=4 and the v2 functions; stop new series with an app built with ANCHOR_SERIES_WRITE=false',n;
  end if;
end;
$hold$;
do $clear_back$
declare
  object_id oid:=to_regprocedure('flowme_private.tu_account_clear_v1()');
  def text; got text; want text;
  old_text constant text:=$q$'tu_time_blocks_v1','tu_anchor_series_v1'$q$;
  new_text constant text:=$q$'tu_time_blocks_v1'$q$;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=object_id;
  -- Already back (base, or the alarm bundle's): nothing to do.
  if got in ('2d59b4fad4cf3330c85e4b3e1646c485','dc133fcfb20ccf9932efb49178136188') then return; end if;
  -- Each body goes back to the one it was made from: base 645453af51ad52c144485fba3aa76e07 -> 2d59b4fad4cf3330c85e4b3e1646c485, alarm cc4eb79b093e8570ee0561474e17771d -> dc133fcfb20ccf9932efb49178136188.
  want:=case got when '645453af51ad52c144485fba3aa76e07' then '2d59b4fad4cf3330c85e4b3e1646c485' when 'cc4eb79b093e8570ee0561474e17771d' then 'dc133fcfb20ccf9932efb49178136188' end;
  if want is null then
    raise exception 'BASE_CHANGED tu_account_clear_v1() expected 645453af51ad52c144485fba3aa76e07 or cc4eb79b093e8570ee0561474e17771d got %',got;
  end if;
  def:=pg_get_functiondef(object_id);
  if (length(def)-length(replace(def,old_text,'')))/length(old_text)<>2 then
    raise exception 'BASE_CHANGED tu_account_clear_v1(): two series allowlist entries expected';
  end if;
  execute replace(def,old_text,new_text);
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=object_id;
  if got is distinct from want then
    raise exception 'AFTER_MISMATCH tu_account_clear_v1() expected % got %',want,got;
  end if;
end;
$clear_back$;
drop function if exists public.flowme_tu_pull_v2(bigint,integer), public.flowme_tu_apply_v2(text,text), public.flowme_tu_backup_v2(), public.flowme_tu_flow_publish_v2(text,text), public.flowme_tu_flow_read_v2(text,text,text);
drop function if exists flowme_private.tu_pull_v2(bigint,integer), flowme_private.tu_apply_v2(text,text), flowme_private.tu_backup_v2(), flowme_private.tu_flow_publish_v2(text,text), flowme_private.tu_flow_read_v2(text,text,text), flowme_private.tu_anchor_series_op_v1(jsonb,jsonb), flowme_private.tu_operation_internal_v2(jsonb,jsonb), flowme_private.tu_page_internal_v2(bigint,bigint,integer,boolean), flowme_private.tu_backup_document_v2();
do $drop$
declare n bigint;
begin
  if to_regclass('flowme_private.tu_anchor_series_v1') is null then return; end if;
  select count(*) into n from flowme_private.tu_anchor_series_v1;
  if n>0 then raise exception 'HOLD: tu_anchor_series_v1 holds % rows; nothing changed',n; end if;
  drop table flowme_private.tu_anchor_series_v1;
end;
$drop$;
notify pgrst, 'reload schema';
commit;
