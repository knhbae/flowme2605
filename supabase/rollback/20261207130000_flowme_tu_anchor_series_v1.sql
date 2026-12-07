-- Rollback of 20261207130000_flowme_tu_anchor_series_v1. First set FLOWME_TU_SERIES_WRITE and FLOWME_TU_SERIES_READ off and redeploy, so no app calls a v2
-- RPC: every app then reads and writes through the v1 functions, which this migration never changed.
-- Drops the v2 functions, the public v2 RPCs and the series op. The table goes only while it holds no row; with rows it stays,
-- unread, with its rows (HOLD: reapply this migration to read them again; no row changes here). tu_account_clear_v1 keeps
-- the table's name in its two allowlists: a listed table that does not exist changes nothing.
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
drop function if exists public.flowme_tu_pull_v2(bigint,integer), public.flowme_tu_apply_v2(text,text), public.flowme_tu_backup_v2(), public.flowme_tu_flow_publish_v2(text,text);
drop function if exists flowme_private.tu_pull_v2(bigint,integer), flowme_private.tu_apply_v2(text,text), flowme_private.tu_backup_v2(), flowme_private.tu_flow_publish_v2(text,text), flowme_private.tu_anchor_series_op_v1(jsonb,jsonb), flowme_private.tu_operation_internal_v2(jsonb,jsonb), flowme_private.tu_page_internal_v2(bigint,bigint,integer,boolean), flowme_private.tu_backup_document_v2();
do $table$
begin
  if to_regclass('flowme_private.tu_anchor_series_v1') is null then return; end if;
  if exists(select 1 from flowme_private.tu_anchor_series_v1) then
    raise notice 'HOLD: tu_anchor_series_v1 holds rows; kept with its rows (FLOWME_TU_SERIES_WRITE must stay off)';
    return;
  end if;
  drop table flowme_private.tu_anchor_series_v1;
end;
$table$;
notify pgrst, 'reload schema';
commit;
