-- Teardown of 20261207130000_flowme_tu_anchor_series_v1, only for an install where FLOWME_TU_SERIES_WRITE was never turned on (r4 rule 5, Codex r3
-- P0-06; FLOW-A2-SPEC 3-4 '쓰기를 열기 전 빈 표일 때만 걷어낸다'). If it was ever on, or nobody knows, do not run this file.
-- It is not the operational rollback: that is the app rollback alone (the previous build and FLOWME_TU_MIN_READ back to 3),
-- with every series switch, the v2 functions and the series left as they are. The write switch is never closed.
-- For a never-opened install: FLOWME_TU_SERIES_READ off and FLOWME_TU_MIN_READ back to 3, redeploy so no app calls a v2
-- RPC, then run this file. It stops (HOLD) with nothing changed if the table holds any row.
-- It drops the v2 functions, the public v2 RPCs, the series op, the guard triggers on tu_folders_v1 / tu_tasks_v1 with
-- their function, and the table, and puts tu_account_clear_v1 back as it
-- was before this migration (Codex r1 FIX 9: the alarm bundle's body when alarm 03 is applied, dc133fcfb20ccf9932efb49178136188; the base body
-- otherwise, 2d59b4fad4cf3330c85e4b3e1646c485).
-- r3 rule 4 (Codex r2 #8, alarm r3): READ COMMITTED is pinned at BEGIN (under REPEATABLE READ the count could miss a first
-- row committed while the lock was awaited). The table is locked (ACCESS EXCLUSIVE, held to commit) before anything reads
-- it, its existence included; its rows are counted only under that lock, and counted again before the drop.
-- A writer that holds the table longer than lock_timeout makes this stop with nothing changed: run it again.
-- One SQL line (alarm 00→01→02 → this → fix 20261208120000_flowme_tu_fix1_v1): roll back in reverse. While the fix is
-- applied (its shared body tu_apply_internal_v1(text,text,boolean) calls this migration's v2 functions), this
-- stops first with nothing changed.
begin isolation level read committed;
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $stage$
begin
  if to_regprocedure('flowme_private.tu_apply_internal_v1(text,text,boolean)') is not null then
    raise exception 'HOLD: 20261208120000_flowme_tu_fix1_v1 is applied; run supabase/rollback/20261208120000_flowme_tu_fix1_v1.sql first. Nothing changed';
  end if;
end;
$stage$;
do $hold$
declare n bigint;
begin
  begin
    lock table flowme_private.tu_anchor_series_v1 in access exclusive mode;
  exception when undefined_table then return;
  end;
  select count(*) into n from flowme_private.tu_anchor_series_v1;
  if n>0 then
    raise exception 'HOLD: tu_anchor_series_v1 holds % rows; nothing changed. Do not tear down: roll back the app only and keep every series switch and the v2 functions',n;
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
-- r5 rule 1: the guard triggers go before their function (the one on the series table only if the table is there).
do $guard_off$
begin
  if to_regclass('flowme_private.tu_anchor_series_v1') is not null then
    drop trigger if exists tu_anchor_series_guard_v1 on flowme_private.tu_anchor_series_v1;
  end if;
  drop trigger if exists tu_anchor_series_guard_trash_v1 on flowme_private.tu_folders_v1;
  drop trigger if exists tu_anchor_series_guard_purge_v1 on flowme_private.tu_folders_v1;
  drop trigger if exists tu_anchor_series_guard_trash_v1 on flowme_private.tu_tasks_v1;
  drop trigger if exists tu_anchor_series_guard_purge_v1 on flowme_private.tu_tasks_v1;
end;
$guard_off$;
drop function if exists flowme_private.tu_pull_v2(bigint,integer), flowme_private.tu_apply_v2(text,text), flowme_private.tu_backup_v2(), flowme_private.tu_flow_publish_v2(text,text), flowme_private.tu_flow_read_v2(text,text,text), flowme_private.tu_anchor_series_op_v1(jsonb,jsonb), flowme_private.tu_operation_internal_v2(jsonb,jsonb), flowme_private.tu_page_internal_v2(bigint,bigint,integer,boolean), flowme_private.tu_backup_document_v2(), flowme_private.tu_anchor_series_guard_v1();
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
