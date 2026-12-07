create or replace function pg_temp.tu_backup_owner_fields_v2(doc jsonb, source_id text, dest_id text)
returns jsonb language plpgsql immutable strict security invoker set search_path=''
as $owner$
declare result jsonb;
begin
  -- A UUID inside a title, note, map key or other user text is content. Only exact owner fields are portable.
  if strpos(doc::text,source_id)=0 then return doc;end if;
  case jsonb_typeof(doc)
    when 'object' then
      select coalesce(jsonb_object_agg(key,case
        when key in ('owner_id','ownerId','actorId') and value=to_jsonb(source_id) then to_jsonb(dest_id)
        when key in ('fields','rec_values','own_values') then value
        else pg_temp.tu_backup_owner_fields_v2(value,source_id,dest_id) end),'{}') into result from jsonb_each(doc);
    when 'array' then
      select coalesce(jsonb_agg(pg_temp.tu_backup_owner_fields_v2(value,source_id,dest_id) order by ord),'[]')
        into result from jsonb_array_elements(doc) with ordinality a(value,ord);
    else return doc;
  end case;
  return result;
end;
$owner$;
revoke all on function pg_temp.tu_backup_owner_fields_v2(jsonb,text,text) from public,anon,authenticated,service_role;

-- Load and call in one operator session. Supply the reviewed backup and its intended signed-in owner.
-- The account's TU rows must be empty. This tool creates no permanent schema objects.
create or replace function pg_temp.restore_tu_backup(actor uuid,doc jsonb) returns void
language plpgsql volatile security invoker set search_path='' set row_security=off set lock_timeout='2s'
as $restore$
declare
  manifest constant jsonb:='[
    ["tu_accounts_v1","state epoch seq purge_floor schema_version migration_id moved_at return_until settings created_at updated_at settings_seq settings_at"],
    ["tu_folders_v1","id parent_id title color icon end_date pinned sort_key closed_on source ext groups seq created_at updated_at deleted_at delete_batch"],
    ["tu_tasks_v1","id parent_id folder_id title memo status percent done_on do_unit do_date do_time due_date wait_since sort_key first_date postpone_count moved_by_hand notify_off repeat_from origin own_values ext groups seq created_at updated_at deleted_at delete_batch"],
    ["tu_day_records_v1","task_id day percent moved_to moved_unit late_days memo do_time done_subtask_ids source ext at_ms device_id seq created_at updated_at deleted_at"],
    ["tu_ops_v1","op_id cmd_id batch_id epoch seq device_id kind entity_id payload result effect client_at server_at"],
    ["tu_conflicts_v1","id entity entity_id grp kept other ext seq created_at updated_at resolved_at resolution resolved_by"],
    ["tu_repeats_v1","id folder_id title memo time checklist rule start_date ends stopped_on prev_repeat_id notify_off origin ext groups delete_batch seq created_at updated_at deleted_at"],
    ["tu_occurrences_v1","repeat_id day status percent time title_snapshot done_on done_item_ids detached_task_id memo ext at_ms device_id seq created_at updated_at deleted_at"],
    ["tu_record_notes_v1","target_type target_id day fields version seq at_ms device_id created_at updated_at deleted_at"],
    ["tu_time_blocks_v1","id target_type target_id day start_min minutes seq at_ms device_id created_at updated_at deleted_at"],
    ["tu_anchor_series_v1","id folder_id anchor_task_id anchor_title start_unit start_offset end_count until_offset definition projection_id origin ext seq at_ms device_id created_at updated_at deleted_at delete_batch"],
    ["tu_day_memos_v1","id day folder_id body sort_key origin ext groups delete_batch seq created_at updated_at deleted_at"],
    ["tu_migrations_v1","id status rules_version source_revision source_token request_hash preview_digest snapshot answers counts checks retained_repeat_days seq_at_commit discarded committed_at returned_at return_fence"],
    ["tu_migration_ledger_v1","migration_id doc_id line_index line_id raw kind dest dest_id dest_field note"],
    ["tu_review_items_v1","migration_id id source doc_id line_id line_index raw reason state resolution seq created_at resolved_at"],
    ["tu_flow_imports_v1","id folder_id flow_ref anchor_date items paused_at push_choice seq created_at updated_at"],
    ["tu_flows_v1","id source_folder_id current_version_id archived derived_from seq created_at updated_at"],
    ["tu_flow_versions_v1","id flow_id number status title summary anchor steps source author_label ext seq created_at published_at"]
  ]';
  -- 기록 종류 v3 (20261124140000) + repeat extras (20261126160000): columns a table may or may not have. A backup made before
  -- those migrations has none of these keys and restores them as null (or '{}' for tu_repeats_v1.own_values); one made after
  -- restores them wherever the columns exist (also after rollback, which keeps the columns). The manifest stays universal.
  added constant jsonb:='{"tu_day_records_v1":["amount","started_at","done_kind"],"tu_occurrences_v1":["amount","started_at","done_kind"],"tu_repeats_v1":["goal","own_values"]}';
  flow_tables constant text[]:=array['tu_flows_v1','tu_flow_versions_v1'];
  wire_format text:=doc->>'format'; owner_ref text:=doc->>'ownerRef';
  has_heads boolean:=to_regclass('flowme_private.tu_flows_v1') is not null;
  has_versions boolean:=to_regclass('flowme_private.tu_flow_versions_v1') is not null;
  notes_table constant text:='tu_record_notes_v1';
  has_notes boolean:=to_regclass('flowme_private.tu_record_notes_v1') is not null;
  -- 시간 조각 (20261202110000): optional like the notes; a backup without the key restores none, one with it needs the table.
  blocks_table constant text:='tu_time_blocks_v1';
  has_blocks boolean:=to_regclass('flowme_private.tu_time_blocks_v1') is not null;
  -- 날짜 미정 일정 보관 (20261207130000): optional like the blocks; read back through tu_backup_document_v2.
  series_table constant text:='tu_anchor_series_v1';
  has_series boolean:=to_regclass('flowme_private.tu_anchor_series_v1') is not null and to_regprocedure('flowme_private.tu_backup_document_v2()') is not null;
  bound_rows jsonb;
  table_names text[]; spec jsonb; target text; fields text[]; actual_fields text[]; key_fields text[]; columns_sql text; select_sql text;
  rows_in jsonb; actual jsonb; populated boolean; inserted bigint; optional_fields text[]; present_fields text[];
  added_table text; plain_doc jsonb; plain_actual jsonb;
begin
  if actor is null or auth.uid() is distinct from actor then raise exception 'restore-owner-mismatch';end if;
  if has_notes and to_regprocedure('flowme_private.tu_record_note_op_v2(jsonb,jsonb)') is null then
    raise exception 'record-notes-rollback: reapply before restore';
  end if;
  perform 1 from auth.users u where u.id=actor for key share;
  if not found then raise exception 'restore-owner-missing';end if;
  if flowme_private.tu_keys_internal_v1(doc,array['format','schemaVersion','exportedAt','state','epoch','cursor','ownerRef','scope','counts','tables']) is not true
    or coalesce(wire_format,'') not in ('flowme-tu-backup/1','flowme-tu-backup/2') or doc->'schemaVersion' is distinct from '1'::jsonb
    or doc->>'scope' is distinct from 'server-snapshot' or coalesce(doc->>'state','') not in ('legacy','moved','returned')
    or not flowme_private.tu_uint_internal_v1(doc->'epoch') or not flowme_private.tu_uint_internal_v1(doc->'cursor')
    or coalesce(owner_ref,'') !~ '^~flowme-tu-owner~([0-9a-f]{64})?$'
    or jsonb_typeof(doc->'exportedAt') is distinct from 'string' or not coalesce(isfinite((doc->>'exportedAt')::timestamptz),false)
    then raise exception 'restore-invalid-envelope';end if;
  if has_heads<>has_versions or wire_format='flowme-tu-backup/2' and not has_heads then raise exception 'restore-schema-mismatch';end if;
  select array_agg(item->>0 order by ord) into table_names from jsonb_array_elements(manifest) with ordinality m(item,ord)
    where (wire_format='flowme-tu-backup/2' or (item->>0)<>all(flow_tables))
      and ((item->>0)<>notes_table or doc->'tables' ? notes_table)
      and ((item->>0)<>blocks_table or doc->'tables' ? blocks_table)
      and ((item->>0)<>series_table or doc->'tables' ? series_table);
  if notes_table=any(table_names) and not has_notes then raise exception 'restore-schema-mismatch';end if;
  if blocks_table=any(table_names) and not has_blocks then raise exception 'restore-schema-mismatch';end if;
  if series_table=any(table_names) and not has_series then raise exception 'restore-schema-mismatch';end if;
  if flowme_private.tu_keys_internal_v1(doc->'tables',table_names) is not true or flowme_private.tu_keys_internal_v1(doc->'counts',table_names) is not true
    then raise exception 'restore-table-set-mismatch';end if;

  -- Parents precede children. All rows of a self-referencing table enter in one statement.
  -- The current-version link is initially deferred by stage 6 and is checked below before returning.
  for spec in select item from jsonb_array_elements(manifest) with ordinality m(item,ord) order by ord loop
    target:=spec->>0;
    if target=notes_table and not has_notes then continue;end if;
    if target=blocks_table and not has_blocks then continue;end if;
    if target=series_table and to_regclass('flowme_private.tu_anchor_series_v1') is null then continue;end if;
    if target=any(flow_tables) and not has_heads then continue;end if;
    fields:=string_to_array(spec->>1,' ');
    select array_agg(a.attname::text) into actual_fields from pg_catalog.pg_attribute a
      where a.attrelid=to_regclass(format('flowme_private.%I',target)) and a.attnum>0 and not a.attisdropped
        and not (target in (notes_table,blocks_table) and a.attgenerated='s' and a.attname in ('task_fk','repeat_fk'));
    select coalesce(array_agg(x),'{}') into optional_fields from jsonb_array_elements_text(coalesce(added->target,'[]')) x;
    -- The table has every manifest column, and beyond them only the added columns (which it may have or not).
    present_fields:=coalesce(array(select x from unnest(optional_fields) x where x=any(actual_fields)),'{}');
    if actual_fields is null or not actual_fields @> (fields||array['owner_id']) or not (fields||present_fields||array['owner_id']) @> actual_fields
      then raise exception 'restore-schema-mismatch';end if;
    -- A backup carrying added values needs their columns: restoring it into a table without them would drop them.
    if exists(select 1 from jsonb_array_elements(case when jsonb_typeof(doc->'tables'->target)='array' then doc->'tables'->target else '[]' end) r(item),
        unnest(optional_fields) x where item ? x and not x=any(present_fields))
      then raise exception 'restore-schema-mismatch';end if;
    execute format('select exists(select 1 from flowme_private.%I where owner_id=$1)',target) into populated using actor;
    if populated then raise exception 'restore-target-not-empty';end if;
    -- A v1 backup carries no Flow editions. On a v2 installation both destination tables must still be empty.
    if target<>all(table_names) then continue;end if;
    select array_agg(a.attname::text) into key_fields from pg_catalog.pg_index i
      join pg_catalog.pg_attribute a on a.attrelid=i.indrelid and a.attnum=any(i.indkey)
      where i.indrelid=to_regclass(format('flowme_private.%I',target)) and i.indisprimary and a.attname<>'owner_id';
    rows_in:=doc->'tables'->target;
    if jsonb_typeof(rows_in) is distinct from 'array' then raise exception 'restore-invalid-rows';end if;
    if doc->'counts'->target is distinct from to_jsonb(jsonb_array_length(rows_in)) or exists(
      select 1 from jsonb_array_elements(rows_in) r(item) where flowme_private.tu_keys_internal_v1(item,fields,present_fields) is not true
        or (item ? 'seq' and (not flowme_private.tu_uint_internal_v1(item->'seq') or item->'seq'>doc->'cursor'))
        or exists(select 1 from unnest(key_fields) k(key_name) where case when key_name='line_index'
          then not flowme_private.tu_uint_internal_v1(item->key_name)
          else jsonb_typeof(item->key_name) is distinct from 'string' or nullif(item->>key_name,'') is null end))
      then raise exception 'restore-invalid-rows';end if;
    if jsonb_array_length(rows_in)=0 then continue;end if;
    -- Added columns a row leaves out are restored as null (or '{}' for tu_repeats_v1.own_values), which is what they held before.
    select string_agg(format('%I',name),',' order by ord),
      string_agg(case when target='tu_repeats_v1' and name='own_values' then format('coalesce(%I,''{}''::jsonb)',name) else format('%I',name) end,',' order by ord)
      into columns_sql,select_sql from unnest(fields||present_fields) with ordinality c(name,ord);
    -- Only identifiers from the fixed manifest enter the statement. The backup supplies bound JSON values.
    bound_rows:=pg_temp.tu_backup_owner_fields_v2(rows_in,owner_ref,actor::text);
    -- Old global-token exports cannot distinguish an embedded source UUID from an ownership reference.
    if strpos(bound_rows::text,owner_ref)>0 then raise exception 'restore-ambiguous-owner-token';end if;
    execute format('insert into flowme_private.%1$I(owner_id,%2$s) select $1,%3$s from jsonb_populate_recordset(null::flowme_private.%1$I,$2)',
      target,columns_sql,select_sql) using actor,bound_rows;
    get diagnostics inserted=row_count;
    if inserted<>jsonb_array_length(rows_in) then raise exception 'restore-count-mismatch';end if;
  end loop;
  if has_heads then
    if exists(select 1 from flowme_private.tu_flows_v1 h where h.owner_id=actor and h.current_version_id is not null
      and not exists(select 1 from flowme_private.tu_flow_versions_v1 v where v.owner_id=h.owner_id and v.flow_id=h.id and v.id=h.current_version_id))
      then raise exception 'restore-current-version-missing';end if;
  end if;
  if has_series then actual:=flowme_private.tu_backup_document_v2(); else actual:=flowme_private.tu_backup_document_v1(); end if;
  if wire_format='flowme-tu-backup/1' and has_heads then
    if actual->>'format' is distinct from 'flowme-tu-backup/2' or actual#>'{tables,tu_flows_v1}' is distinct from '[]'::jsonb
      or actual#>'{tables,tu_flow_versions_v1}' is distinct from '[]'::jsonb then raise exception 'restore-schema-mismatch';end if;
    actual:=actual||jsonb_build_object('format',wire_format,'tables',(actual->'tables')-flow_tables,'counts',(actual->'counts')-flow_tables);
  end if;
  if (actual-'exportedAt') is distinct from (doc-'exportedAt') then
    -- After a rollback (20261124140000 or 20261126160000) the backup function may stop writing that migration's added
    -- columns while they stay in the tables (restored above, unread): strip only those rolled-back columns before
    -- comparing. Columns whose migration is still active remain strictly compared.
    plain_doc:=doc-'exportedAt'; plain_actual:=actual-'exportedAt';
    for added_table in select jsonb_object_keys(added) loop
      if jsonb_typeof(plain_doc->'tables'->added_table)='array' then
        plain_doc:=jsonb_set(plain_doc,array['tables',added_table],coalesce((select jsonb_agg(
          item-coalesce(array(select x from jsonb_array_elements_text(added->added_table) x
            where (case when x='own_values' then to_regprocedure('flowme_private.tu_quiet_repeat_extras_v1(jsonb)') is null
                        else to_regprocedure('flowme_private.tu_quiet_progress_v1(numeric,timestamptz,text)') is null end)
              and not exists(select 1 from jsonb_array_elements(coalesce(plain_actual->'tables'->added_table,'[]')) a(row_item) where a.row_item ? x)),'{}'::text[])
          order by ord)
          from jsonb_array_elements(plain_doc->'tables'->added_table) with ordinality r(item,ord)),'[]'));
      end if;
    end loop;
    if plain_actual is distinct from plain_doc then raise exception 'restore-round-trip-mismatch';end if;
  end if;
exception when unique_violation then raise exception 'restore-identity-conflict';
  when data_exception or integrity_constraint_violation then raise exception 'restore-invalid-data';
end;
$restore$;
revoke all on function pg_temp.restore_tu_backup(uuid,jsonb) from public,anon,authenticated,service_role;
