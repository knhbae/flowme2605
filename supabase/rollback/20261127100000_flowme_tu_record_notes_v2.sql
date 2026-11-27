-- Restore the production bodies. Keep note rows, receipts and the legacy preservation triggers.
-- Disable backup and migration commit at both authenticated entry points until the migration is reapplied.
-- The restore operator checks the same interval. Reapply advances the pull floor for owners with notes.
begin;
set local search_path=pg_catalog;
do $guard$
declare r record; got text;
begin
  for r in select * from (values
      ('tu_account_clear_v1()','f8eb3fda8df73f079826f4fed5ec1c8b','16ab22700b43120524a1592f561fef1a'),
      ('tu_operation_internal_v1(jsonb,jsonb)','2d92c2ee07a9e77495376638de31ddcd','34e363bd59aeca3ec6ac810e0d458766'),
      ('tu_page_internal_v1(bigint,bigint,integer,boolean)','42e7458fdf09d849359da99357dea9e8','8ad8f4846a787c7a38661154cba44cad'),
      ('tu_backup_document_v1()','f7ecd18cbae9292a8461f79c1494553d','56b20db4653e67ac99c58117453e9e55'),
      ('tu_migration_rows_v1(bigint)','189c5bcbbdf91d385f7cda74ac88edc6','5eb874007b60a929507dbb83c46325a2'),
      ('tu_migration_fill_v1(jsonb,jsonb,bigint)','f29bccb72289777dea11564717373c3c','7d54c21777e522d40a781831d9a49392'),
      ('tu_check_repeat_note_v2()',null::text,'a02f7ffa7acac09b2a4c647b1aed5407'),
      ('tu_prune_repeat_notes_v2()',null::text,'fe6557f7d5bdae240e9a56892aa16cf7'),
      ('tu_keep_legacy_note_v2()',null::text,'89912407f14a883e61f389c8e1cd0a10'),
      ('tu_backup_owner_fields_v2(jsonb,text,text)',null::text,'7718212341701a3f5b27f79d26b76a6c'),
      ('tu_record_values_valid_v2(jsonb)',null::text,'45e4d804a1ff9535372b3840bc93fb52'),
      ('tu_record_note_op_v2(jsonb,jsonb)',null::text,'4106e2ffbecec11dc614574ffe681890')
    ) v(signature,base_md5,applied_md5) loop
    select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p
      where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if got is distinct from r.base_md5 and got is distinct from r.applied_md5 then
      raise exception 'BASE_CHANGED % expected % or % got %',r.signature,r.base_md5,r.applied_md5,got;
    end if;
  end loop;
  -- Pin the full PostgreSQL definition (table, timing, events/columns, WHEN, function) and firing mode.
  for r in select * from (values
    ('tu_keep_record_note','tu_day_records_v1','BEFORE DELETE OR UPDATE OF deleted_at','FOR EACH ROW WHEN ((old.ext ? ''rec_values''::text))','tu_keep_legacy_note_v2',false),
    ('tu_keep_occurrence_note','tu_occurrences_v1','BEFORE DELETE OR UPDATE OF deleted_at','FOR EACH ROW WHEN ((old.ext ? ''rec_values''::text))','tu_keep_legacy_note_v2',false),
    ('tu_check_repeat_note','tu_record_notes_v1','BEFORE INSERT OR UPDATE OF owner_id, target_type, target_id, day','FOR EACH ROW WHEN ((new.target_type = ''repeat''::text))','tu_check_repeat_note_v2',true),
    ('tu_prune_series_notes','tu_repeats_v1','AFTER DELETE','REFERENCING OLD TABLE AS removed FOR EACH STATEMENT','tu_prune_repeat_notes_v2',true),
    ('tu_prune_occurrence_notes','tu_occurrences_v1','AFTER DELETE','REFERENCING OLD TABLE AS removed FOR EACH STATEMENT','tu_prune_repeat_notes_v2',true)
  ) v(label,relation,events,conditions,fn,added) loop
    select pg_get_triggerdef(t.oid) into got from pg_trigger t
      where t.tgrelid=to_regclass('flowme_private.'||r.relation) and t.tgname=r.label and t.tgenabled='O';
    if got is distinct from format('CREATE TRIGGER %s %s ON flowme_private.%s %s EXECUTE FUNCTION flowme_private.%s()',
        r.label,r.events,r.relation,r.conditions,r.fn) then raise exception 'BASE_CHANGED trigger %',r.label; end if;
  end loop;
end;
$guard$;

-- Restore the morning-push account-erasure guard; the retained note table blocks deletion until reapply.
create or replace function flowme_private.tu_account_clear_v1() returns boolean language plpgsql stable security invoker set search_path='' set row_security=off
as $clear$
declare actor uuid:=auth.uid();
begin
 if actor is null then return false;end if;
 if to_regclass('auth.refresh_tokens') is null or to_regclass('auth.identities') is null then return false;end if;
 if exists(select 1 from auth.refresh_tokens r where r.user_id::text=actor::text and not exists(
   select 1 from auth.sessions sess where sess.id=r.session_id and sess.user_id=actor)) then return false;end if;
 if exists(select 1 from pg_catalog.pg_namespace n where left(n.nspname,16)='flowme_snapshot_') then return false;end if;
 if exists(select 1 from pg_catalog.pg_constraint k join pg_catalog.pg_class t on t.oid=k.conrelid join pg_catalog.pg_namespace n on n.oid=t.relnamespace
   where k.contype='f' and k.confrelid='auth.users'::regclass and not (
      n.nspname='auth' and t.relname in ('identities','sessions','mfa_factors','one_time_tokens','webauthn_credentials','oauth_authorizations','oauth_consents') and k.confdeltype='c'
     or n.nspname='storage' and t.relname='objects' or n.nspname='public' and t.relname='flowme_alpha_accounts'
     or n.nspname='flowme_private' and t.relname in ('alpha_social_identities_v1','alpha_social_rate_v1','alpha_preservation_archives_v1','alpha_social_media_v1') or n.nspname='flowme_private' and t.relname='tu_accounts_v1' and k.conname='tu_accounts_auth_owner_stage7' and k.confdeltype='a'))
 then return false;end if;
 if exists(select 1 from pg_catalog.pg_class t join pg_catalog.pg_namespace n on n.oid=t.relnamespace
  where t.relkind in ('r','p','m') and n.nspname in ('public','flowme_private')
   and exists(select 1 from pg_catalog.pg_attribute a where a.attrelid=t.oid and not a.attisdropped and a.attnum>0 and a.attname in ('owner_id','user_id','actor_id'))
   and not ((n.nspname='public' and t.relname='flowme_alpha_accounts') or (n.nspname='flowme_private' and t.relname in
    ('alpha_operations_v1','alpha_social_identities_v1','alpha_social_media_v1','alpha_preservation_archives_v1','alpha_social_rate_v1','alpha_official_identities_v1',
     'tu_accounts_v1','tu_folders_v1','tu_tasks_v1','tu_day_records_v1','tu_ops_v1','tu_conflicts_v1','tu_repeats_v1','tu_occurrences_v1','tu_day_memos_v1',
     'tu_migrations_v1','tu_migration_ledger_v1','tu_review_items_v1','tu_flow_imports_v1','tu_flows_v1','tu_flow_versions_v1','tu_push_v1')))) then return false;end if;
 -- Unknown children without owner_id can also cascade across the application boundary.
 if exists(select 1 from pg_catalog.pg_constraint k join pg_catalog.pg_class target on target.oid=k.confrelid join pg_catalog.pg_namespace tn on tn.oid=target.relnamespace
   join pg_catalog.pg_class child on child.oid=k.conrelid join pg_catalog.pg_namespace cn on cn.oid=child.relnamespace
   where k.contype='f' and ((tn.nspname='public' and target.relname='flowme_alpha_accounts')
     or (tn.nspname='flowme_private' and (target.relname like 'tu\_%' escape '\' or target.relname in ('alpha_social_identities_v1','alpha_operations_v1','alpha_social_rate_v1','alpha_preservation_archives_v1'))))
     and not (cn.nspname='flowme_private' and child.relname in ('alpha_operations_v1','alpha_official_identities_v1','tu_folders_v1','tu_tasks_v1','tu_day_records_v1','tu_ops_v1',
      'tu_conflicts_v1','tu_repeats_v1','tu_occurrences_v1','tu_day_memos_v1','tu_migrations_v1','tu_migration_ledger_v1','tu_review_items_v1','tu_flow_imports_v1','tu_flows_v1','tu_flow_versions_v1','tu_push_v1'))) then return false;end if;
 if exists(select 1 from storage.objects o where o.owner_id=actor::text or to_jsonb(o)->>'owner'=actor::text or split_part(o.name,'/',1)=actor::text)
   or exists(select 1 from flowme_private.alpha_social_media_v1 m where m.owner_id=actor) then return false;end if;
 return true;
exception when undefined_table or undefined_column or insufficient_privilege then return false;
end;$clear$;

create or replace function flowme_private.tu_operation_internal_v1(op jsonb,mark jsonb) returns jsonb language plpgsql volatile security invoker set search_path=''
as $guard$
declare actor uuid:=auth.uid(); target_id text:=op->>'id'; prior_when jsonb;old_manual boolean; undo_manual boolean;answer jsonb;
begin
 if op->>'kind'='conflict.resolve' then
  select c.entity_id into target_id from flowme_private.tu_conflicts_v1 c where c.owner_id=actor and c.id=op->>'id' and c.grp='when';
 end if;
 if op->>'kind' in ('task.move','conflict.resolve') then
  select jsonb_build_array(t.do_unit,t.do_date,t.do_time),t.moved_by_hand into prior_when,old_manual from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=target_id;
 end if;
 answer:=flowme_private.tu_operation_before_flow_v1(op,mark);
 -- 11/23 (owner approval): a task imported from a Flow may now be moved past the Flow's anchor date.
 if op->>'kind' in ('task.move','conflict.resolve') and old_manual is not null then
  if op ? 'undoOf' then select (o.effect->>'manualBefore')::boolean into undo_manual from flowme_private.tu_ops_v1 o where o.owner_id=actor and o.op_id=op->>'undoOf';end if;
  update flowme_private.tu_tasks_v1 t set moved_by_hand=coalesce(undo_manual,true) where t.owner_id=actor and t.id=target_id
    and jsonb_build_array(t.do_unit,t.do_date,t.do_time) is distinct from prior_when
    and exists(select 1 from flowme_private.tu_flow_imports_v1 i where i.owner_id=t.owner_id and i.id=t.origin->>'import_id' and i.flow_ref->>'undone'='false');
  if found then answer:=jsonb_set(answer,'{effect}',coalesce(nullif(answer->'effect','null'::jsonb),'{}'::jsonb)||jsonb_build_object('manualBefore',old_manual));end if;
 end if;
 return answer;
end;$guard$;

create or replace function flowme_private.tu_page_internal_v1(cursor_seq bigint, hi bigint, max_rows int, for_apply boolean)
returns jsonb language plpgsql stable security invoker set search_path = ''
as $page$
declare
  actor uuid := auth.uid();
  cutoff bigint;
  next_seq bigint;
  rows_value jsonb;
  conflicts_value jsonb;
begin
  -- STABLE gives all of these reads the caller's one statement snapshot.
  select s.seq into cutoff from (
    select t.seq from flowme_private.tu_tasks_v1 t where t.owner_id = actor and t.seq > cursor_seq and t.seq <= hi
    union all
    select f.seq from flowme_private.tu_folders_v1 f where f.owner_id = actor and f.seq > cursor_seq and f.seq <= hi
    union all
    select r.seq from flowme_private.tu_day_records_v1 r where r.owner_id = actor and r.seq > cursor_seq and r.seq <= hi

    union all select t.seq from flowme_private.tu_repeats_v1 t where t.owner_id=actor and t.seq>cursor_seq and t.seq<=hi
    union all select t.seq from flowme_private.tu_occurrences_v1 t where t.owner_id=actor and t.seq>cursor_seq and t.seq<=hi
    union all select t.seq from flowme_private.tu_day_memos_v1 t where t.owner_id=actor and t.seq>cursor_seq and t.seq<=hi
    union all select a.settings_seq from flowme_private.tu_accounts_v1 a where a.owner_id=actor and a.settings_seq>cursor_seq and a.settings_seq<=hi
  ) s order by s.seq offset (case when for_apply then max_rows else max_rows - 1 end) limit 1;
  next_seq := coalesce(cutoff, hi);
  if not for_apply or (cutoff is null and not exists(select 1 from flowme_private.tu_accounts_v1 a where a.owner_id=actor and a.purge_floor>cursor_seq)) then
    select pg_catalog.jsonb_build_object(
      'tasks', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) - 'owner_id' order by t.seq, t.id collate pg_catalog."C")
        from flowme_private.tu_tasks_v1 t where t.owner_id = actor and t.seq > cursor_seq and t.seq <= next_seq), '[]'::jsonb),
      'folders', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(f) - 'owner_id' order by f.seq, f.id collate pg_catalog."C")
        from flowme_private.tu_folders_v1 f where f.owner_id = actor and f.seq > cursor_seq and f.seq <= next_seq), '[]'::jsonb),
      'dayRecords', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) - 'owner_id' -flowme_private.tu_quiet_progress_v1(r.amount,r.started_at,r.done_kind) order by r.seq, r.task_id collate pg_catalog."C", r.day)
        from flowme_private.tu_day_records_v1 r where r.owner_id = actor and r.seq > cursor_seq and r.seq <= next_seq), '[]'::jsonb)
,
      'repeats', coalesce((select jsonb_agg(to_jsonb(x)-'owner_id'-flowme_private.tu_quiet_goal_v1(x.goal)-flowme_private.tu_quiet_repeat_extras_v1(x.own_values) order by x.seq) from flowme_private.tu_repeats_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
      'occurrences', coalesce((select jsonb_agg(to_jsonb(x)-'owner_id'-flowme_private.tu_quiet_progress_v1(x.amount,x.started_at,x.done_kind) order by x.seq) from flowme_private.tu_occurrences_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
      'dayMemos', coalesce((select jsonb_agg(to_jsonb(x)-'owner_id' order by x.seq) from flowme_private.tu_day_memos_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
      'preferences',coalesce((select jsonb_agg(jsonb_build_object('id','account','seq',a.settings_seq,'updated_at',a.settings_at,'settings',a.settings)) from flowme_private.tu_accounts_v1 a where a.owner_id=actor and a.settings_seq>cursor_seq and a.settings_seq<=next_seq),'[]'::jsonb)
    ) into rows_value;
    -- Keep v1/v2 rows byte-shape compatible until this account actually uses an added row family.
    rows_value:=rows_value-array(select member.name from pg_catalog.jsonb_each(rows_value) as member(name,val)
      where member.name in ('repeats','occurrences','dayMemos','preferences') and member.val='[]'::jsonb);
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) - 'owner_id' order by c.seq, c.id collate pg_catalog."C"), '[]'::jsonb)
    into conflicts_value from flowme_private.tu_conflicts_v1 c where c.owner_id = actor and c.resolved_at is null;
  return pg_catalog.jsonb_build_object('rows', rows_value, 'next', next_seq, 'conflicts', conflicts_value);
end;
$page$;

create or replace function flowme_private.tu_backup_document_v1()
returns jsonb language plpgsql stable security invoker set search_path='' set row_security=off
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
    'tu_day_records_v1',coalesce((select jsonb_agg(to_jsonb(row_data)-flowme_private.tu_quiet_progress_v1(row_data.amount,row_data.started_at,row_data.done_kind) order by row_data.seq,row_data.task_id,row_data.day) from (
      select r.task_id,r.day,r.percent,r.moved_to,r.moved_unit,r.late_days,r.memo,r.do_time,
        r.done_subtask_ids,r.source,r.ext,r.at_ms,r.device_id,r.seq,r.created_at,r.updated_at,r.amount,r.started_at,r.done_kind,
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
    'tu_repeats_v1',coalesce((select jsonb_agg(to_jsonb(row_data)-flowme_private.tu_quiet_goal_v1(row_data.goal)-flowme_private.tu_quiet_repeat_extras_v1(row_data.own_values) order by row_data.seq,row_data.id) from (
      select r.id,r.folder_id,r.title,r.memo,r."time",r.checklist,r.rule,r.start_date,
        r.ends,r.stopped_on,r.prev_repeat_id,r.notify_off,r.origin,r.ext,r.groups,r.delete_batch,r.goal,r.own_values,
        r.seq,r.created_at,r.updated_at,r.deleted_at
        from flowme_private.tu_repeats_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_occurrences_v1',coalesce((select jsonb_agg(to_jsonb(row_data)-flowme_private.tu_quiet_progress_v1(row_data.amount,row_data.started_at,row_data.done_kind) order by row_data.seq,row_data.repeat_id,row_data.day) from (
      select r.repeat_id,r.day,r.status,r.percent,r."time",r.title_snapshot,r.done_on,r.done_item_ids,
        r.detached_task_id,r.memo,r.ext,r.at_ms,r.device_id,r.seq,r.created_at,r.updated_at,r.amount,r.started_at,r.done_kind,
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
,
    'tu_flows_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (select r.id,r.source_folder_id,r.current_version_id,r.archived,r.derived_from,r.seq,r.created_at,r.updated_at
      from flowme_private.tu_flows_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_flow_versions_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (select r.id,r.flow_id,r.number,r.status,r.title,r.summary,r.anchor,r.steps,r.source,r.author_label,r.ext,r.seq,r.created_at,r.published_at
      from flowme_private.tu_flow_versions_v1 r where r.owner_id=actor) row_data),'[]'::jsonb)
  ) into table_rows;
  head:=table_rows#>'{tu_accounts_v1,0}';
  select jsonb_object_agg(t.name,jsonb_array_length(t.rows_value)) into totals from jsonb_each(table_rows) t(name,rows_value);
  wire:=table_rows::text;
  -- Rebinding the one token to the restoring owner recreates account references inside old snapshots and receipt payloads.
  while strpos(wire,owner_ref)>0 loop owner_ref:='~flowme-tu-owner~'||flowme_private.tu_migration_hash_v1(owner_ref);end loop;
  return jsonb_build_object('format','flowme-tu-backup/2','schemaVersion',coalesce((head->>'schema_version')::int,1),
    'scope','server-snapshot','exportedAt',statement_timestamp(),'state',coalesce(head->>'state','legacy'),
    'epoch',coalesce((head->>'epoch')::int,0),'cursor',coalesce((head->>'seq')::bigint,0),
    'ownerRef',owner_ref,'counts',totals,'tables',replace(wire,actor::text,owner_ref)::jsonb);
end;
$backup$;

create or replace function flowme_private.tu_migration_rows_v1(after_seq bigint)
returns jsonb language plpgsql stable security invoker set search_path=''
as $fn$
declare actor uuid:=auth.uid();
begin
  return jsonb_build_object(
    'folders',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.id) from flowme_private.tu_folders_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'tasks',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.id) from flowme_private.tu_tasks_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'dayRecords',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id'-flowme_private.tu_quiet_progress_v1(r.amount,r.started_at,r.done_kind) order by r.seq,r.task_id,r.day) from flowme_private.tu_day_records_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'repeats',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id'-flowme_private.tu_quiet_goal_v1(r.goal)-flowme_private.tu_quiet_repeat_extras_v1(r.own_values) order by r.seq,r.id) from flowme_private.tu_repeats_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'occurrences',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id'-flowme_private.tu_quiet_progress_v1(r.amount,r.started_at,r.done_kind) order by r.seq,r.repeat_id,r.day) from flowme_private.tu_occurrences_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'dayMemos',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.id) from flowme_private.tu_day_memos_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'imports',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.id) from flowme_private.tu_flow_imports_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'conflicts',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.id) from flowme_private.tu_conflicts_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'operations',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.op_id) from flowme_private.tu_ops_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'reviews',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.migration_id,r.id) from flowme_private.tu_review_items_v1 r where r.owner_id=actor and r.seq>after_seq
      and r.migration_id=(select a.migration_id from flowme_private.tu_accounts_v1 a where a.owner_id=actor)),'[]'::jsonb),
    'preferences',coalesce((select jsonb_agg(jsonb_build_object('id','account','settings',a.settings,'seq',a.settings_seq,'updated_at',a.settings_at)) from flowme_private.tu_accounts_v1 a where a.owner_id=actor and a.settings_seq>after_seq),'[]'::jsonb));
end;
$fn$;

create or replace function flowme_private.tu_migration_fill_v1(rows_value jsonb, imports_value jsonb, start_seq bigint)
returns bigint language plpgsql volatile security invoker set search_path=''
as $fn$
declare actor uuid:=auth.uid(); high bigint:=start_seq; inserted_ct integer;
begin
  if not flowme_private.tu_keys_internal_v1(rows_value,array['folders','tasks','dayRecords','dayMemos','repeats','occurrences']) then raise exception using errcode='TU004',message='migration-check';end if;
  insert into flowme_private.tu_folders_v1 select prepared.*
    from jsonb_array_elements(rows_value->'folders') with ordinality src(item,pos)
    cross join lateral jsonb_populate_record(null::flowme_private.tu_folders_v1,src.item||jsonb_build_object('owner_id',actor,'seq',high+src.pos,'created_at',now(),'updated_at',now())) prepared;
  get diagnostics inserted_ct=row_count; high:=high+inserted_ct;
  insert into flowme_private.tu_tasks_v1 select prepared.*
    from jsonb_array_elements(rows_value->'tasks') with ordinality src(item,pos)
    cross join lateral jsonb_populate_record(null::flowme_private.tu_tasks_v1,src.item||jsonb_build_object('owner_id',actor,'seq',high+src.pos,'created_at',now(),'updated_at',now())) prepared;
  get diagnostics inserted_ct=row_count; high:=high+inserted_ct;
  insert into flowme_private.tu_day_records_v1 select prepared.*
    from jsonb_array_elements(rows_value->'dayRecords') with ordinality src(item,pos)
    cross join lateral jsonb_populate_record(null::flowme_private.tu_day_records_v1,src.item||jsonb_build_object('owner_id',actor,'seq',high+src.pos,'created_at',now(),'updated_at',now())) prepared;
  get diagnostics inserted_ct=row_count; high:=high+inserted_ct;
  insert into flowme_private.tu_day_memos_v1 select prepared.*
    from jsonb_array_elements(rows_value->'dayMemos') with ordinality src(item,pos)
    cross join lateral jsonb_populate_record(null::flowme_private.tu_day_memos_v1,src.item||jsonb_build_object('owner_id',actor,'seq',high+src.pos,'created_at',now(),'updated_at',now())) prepared;
  get diagnostics inserted_ct=row_count; high:=high+inserted_ct;
  insert into flowme_private.tu_repeats_v1 select prepared.*
    from jsonb_array_elements(rows_value->'repeats') with ordinality src(item,pos)
    cross join lateral jsonb_populate_record(null::flowme_private.tu_repeats_v1,src.item||jsonb_build_object('owner_id',actor,'seq',high+src.pos,'created_at',now(),'updated_at',now(),'own_values',coalesce(nullif(src.item->'own_values','null'::jsonb),'{}'::jsonb))) prepared;
  get diagnostics inserted_ct=row_count; high:=high+inserted_ct;
  insert into flowme_private.tu_occurrences_v1 select prepared.*
    from jsonb_array_elements(rows_value->'occurrences') with ordinality src(item,pos)
    cross join lateral jsonb_populate_record(null::flowme_private.tu_occurrences_v1,src.item||jsonb_build_object('owner_id',actor,'seq',high+src.pos,'created_at',now(),'updated_at',now())) prepared;
  get diagnostics inserted_ct=row_count; high:=high+inserted_ct;
  insert into flowme_private.tu_flow_imports_v1(owner_id,id,folder_id,flow_ref,anchor_date,items,seq)
    select actor,src.item->>'id',src.item->>'folder_id',src.item->'flow_ref',(src.item->>'anchor_date')::date,src.item->'items',high+src.pos
    from jsonb_array_elements(imports_value) with ordinality src(item,pos);
  get diagnostics inserted_ct=row_count;return high+inserted_ct;
end;
$fn$;

drop function if exists flowme_private.tu_record_note_op_v2(jsonb,jsonb);
drop function if exists flowme_private.tu_backup_owner_fields_v2(jsonb,text,text);
revoke execute on function public.flowme_tu_backup_v1(), flowme_private.tu_backup_v1(), public.flowme_tu_migrate_commit_v1(text,text), flowme_private.tu_migrate_commit_v1(text,text) from authenticated;
commit;
