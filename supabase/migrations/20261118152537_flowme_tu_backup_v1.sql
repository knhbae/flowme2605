-- Read-only, portable TU snapshot. All relation reads share the caller's statement snapshot.
begin;
create function flowme_private.tu_backup_document_v1()
returns jsonb language plpgsql stable security invoker set search_path=''
as $backup$
declare actor uuid:=auth.uid(); table_rows jsonb; head jsonb; totals jsonb; wire text; owner_ref text:='~flowme-tu-owner~';
begin
  if actor is null then raise insufficient_privilege;end if;
  select jsonb_build_object(
    'tu_accounts_v1',coalesce((select jsonb_agg(to_jsonb(row_data)) from (
      select r.state,r.epoch,r.seq,r.purge_floor,r.schema_version,r.migration_id,r.moved_at,r.return_until,
        r.settings,r.created_at,r.updated_at,r.settings_seq,r.settings_at
        from flowme_private.tu_accounts_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_folders_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (
      select r.id,r.parent_id,r.title,r.color,r.icon,r.end_date,r.pinned,r.sort_key,
        r.closed_on,r.source,r.ext,r.groups,r.seq,r.created_at,r.updated_at,r.deleted_at,
        r.delete_batch
        from flowme_private.tu_folders_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_tasks_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (
      select r.id,r.parent_id,r.folder_id,r.title,r.memo,r.status,r.percent,r.done_on,
        r.do_unit,r.do_date,r.do_time,r.due_date,r.wait_since,r.sort_key,r.first_date,r.postpone_count,
        r.moved_by_hand,r.notify_off,r.repeat_from,r.origin,r.own_values,r.ext,r.groups,r.seq,
        r.created_at,r.updated_at,r.deleted_at,r.delete_batch
        from flowme_private.tu_tasks_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_day_records_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.task_id,row_data.day) from (
      select r.task_id,r.day,r.percent,r.moved_to,r.moved_unit,r.late_days,r.memo,r.do_time,
        r.done_subtask_ids,r.source,r.ext,r.at_ms,r.device_id,r.seq,r.created_at,r.updated_at,
        r.deleted_at
        from flowme_private.tu_day_records_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_ops_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.op_id) from (
      select r.op_id,r.cmd_id,r.batch_id,r.epoch,r.seq,r.device_id,r.kind,r.entity_id,
        r.payload,r.result,r.effect,r.client_at,r.server_at
        from flowme_private.tu_ops_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_conflicts_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (
      select r.id,r.entity,r.entity_id,r.grp,r.kept,r.other,r.ext,r.seq,
        r.created_at,r.updated_at,r.resolved_at,r.resolution,r.resolved_by
        from flowme_private.tu_conflicts_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_repeats_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (
      select r.id,r.folder_id,r.title,r.memo,r."time",r.checklist,r.rule,r.start_date,
        r.ends,r.stopped_on,r.prev_repeat_id,r.notify_off,r.origin,r.ext,r.groups,r.delete_batch,
        r.seq,r.created_at,r.updated_at,r.deleted_at
        from flowme_private.tu_repeats_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_occurrences_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.repeat_id,row_data.day) from (
      select r.repeat_id,r.day,r.status,r.percent,r."time",r.title_snapshot,r.done_on,r.done_item_ids,
        r.detached_task_id,r.memo,r.ext,r.at_ms,r.device_id,r.seq,r.created_at,r.updated_at,
        r.deleted_at
        from flowme_private.tu_occurrences_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_day_memos_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (
      select r.id,r.day,r.folder_id,r.body,r.sort_key,r.origin,r.ext,r.groups,
        r.delete_batch,r.seq,r.created_at,r.updated_at,r.deleted_at
        from flowme_private.tu_day_memos_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_migrations_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.committed_at,row_data.id) from (
      select r.id,r.status,r.rules_version,r.source_revision,r.source_token,r.request_hash,r.preview_digest,r.snapshot,
        r.answers,r.counts,r.checks,r.retained_repeat_days,r.seq_at_commit,r.discarded,r.committed_at,r.returned_at,
        r.return_fence
        from flowme_private.tu_migrations_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_migration_ledger_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.migration_id,row_data.doc_id,row_data.line_index) from (
      select r.migration_id,r.doc_id,r.line_index,r.line_id,r.raw,r.kind,r.dest,r.dest_id,
        r.dest_field,r.note
        from flowme_private.tu_migration_ledger_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_review_items_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.migration_id,row_data.doc_id,row_data.line_index,row_data.id) from (
      select r.migration_id,r.id,r.source,r.doc_id,r.line_id,r.line_index,r.raw,r.reason,
        r.state,r.resolution,r.seq,r.created_at,r.resolved_at
        from flowme_private.tu_review_items_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_flow_imports_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (
      select r.id,r.folder_id,r.flow_ref,r.anchor_date,r.items,r.paused_at,r.push_choice,r.seq,
        r.created_at,r.updated_at
        from flowme_private.tu_flow_imports_v1 r where r.owner_id=actor) row_data),'[]'::jsonb)
  ) into table_rows;
  head:=table_rows#>'{tu_accounts_v1,0}';
  select jsonb_object_agg(t.name,jsonb_array_length(t.rows_value)) into totals from jsonb_each(table_rows) t(name,rows_value);
  wire:=table_rows::text;
  -- Rebinding the one token to the restoring owner recreates account references inside old snapshots and receipt payloads.
  while strpos(wire,owner_ref)>0 loop owner_ref:='~flowme-tu-owner~'||flowme_private.tu_migration_hash_v1(owner_ref);end loop;
  return jsonb_build_object('format','flowme-tu-backup/1','schemaVersion',coalesce((head->>'schema_version')::int,1),
    'scope','server-snapshot','exportedAt',statement_timestamp(),'state',coalesce(head->>'state','legacy'),
    'epoch',coalesce((head->>'epoch')::int,0),'cursor',coalesce((head->>'seq')::bigint,0),
    'ownerRef',owner_ref,'counts',totals,'tables',replace(wire,actor::text,owner_ref)::jsonb);
end;
$backup$;
revoke all on function flowme_private.tu_backup_document_v1() from public, anon, authenticated, service_role;

create function flowme_private.tu_backup_v1()
returns jsonb language plpgsql stable security definer set search_path=''
as $auth$
declare actor uuid:=auth.uid(); document jsonb;
begin
  if actor is null or flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
  document:=flowme_private.tu_backup_document_v1();
  if flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
  -- The gateway compares subject with the verified session; only value goes into the file.
  return jsonb_build_object('ok',true,'subject',actor,'value',document);
end;
$auth$;
revoke all on function flowme_private.tu_backup_v1() from public, anon, authenticated, service_role;
create function public.flowme_tu_backup_v1()
returns jsonb language sql stable security invoker set search_path=''
as $rpc$ select flowme_private.tu_backup_v1(); $rpc$;
revoke all on function public.flowme_tu_backup_v1() from public, anon, authenticated, service_role;
grant execute on function flowme_private.tu_backup_v1() to authenticated;
grant execute on function public.flowme_tu_backup_v1() to authenticated;
commit;
