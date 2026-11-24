BEGIN;
set local lock_timeout='2s';
set local statement_timeout='30s';
set local idle_in_transaction_session_timeout='5s';
-- Send the entire file in ONE simple-query string against the stage-1-only baseline.
-- Only the last JSON row is a result. A separate session must verify the operational baseline afterwards.
create temp view tu_rehearsal_fingerprint as
select md5(string_agg(line, E'\n' order by line)) as fingerprint, count(*) as objects from (
  select 'fn ' || p.oid::regprocedure::text || ' ' || md5(pg_get_functiondef(p.oid)) || ' ' || coalesce(p.proacl::text, '-') as line
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public','flowme_private') and p.prokind = 'f' and p.proname !~ '^(tu_|flowme_tu_)'
  union all
  select 'tbl ' || n.nspname || '.' || c.relname || ' ' || c.relrowsecurity || c.relforcerowsecurity || ' ' || coalesce(c.relacl::text, '-') || ' ' ||
         (select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull, ',' order by a.attnum)
            from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.relkind = 'r' and n.nspname in ('public','flowme_private') and c.relname !~ '^tu_'
  union all
  select 'con ' || n.nspname || '.' || c.relname || ' ' || k.conname || ' ' || pg_get_constraintdef(k.oid)
    from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public','flowme_private') and c.relname !~ '^tu_'
  union all
  select 'idx ' || n.nspname || '.' || c.relname || ' ' || pg_get_indexdef(i.indexrelid)
    from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public','flowme_private') and c.relname !~ '^tu_'
  union all
  select 'trg ' || n.nspname || '.' || c.relname || ' ' || pg_get_triggerdef(t.oid)
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
   where not t.tgisinternal and n.nspname in ('public','flowme_private','auth')
  union all
  select 'ritrg ' || x.tbl || ' ' || x.n::text from (
    select n.nspname || '.' || c.relname as tbl, count(*) as n
      from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
     where t.tgisinternal and n.nspname in ('public','flowme_private','auth') and c.relname !~ '^tu_' group by 1) x
  union all
  select 'pol ' || schemaname || '.' || tablename || ' ' || policyname || ' ' || cmd || ' ' || coalesce(qual, '-') || ' ' || coalesce(with_check, '-')
    from pg_policies where schemaname in ('public','flowme_private')
  union all
  select 'nsp ' || nspname || ' ' || coalesce(nspacl::text, '-') from pg_namespace where nspname in ('public','flowme_private')
) s;
create temp table tu_rehearsal_before as select f.*, (select count(*) from public.flowme_alpha_accounts) as accounts,
  'flowme_private.alpha_command_signing_keys_v1'::regclass::oid as key_oid, 'flowme_private.alpha_social_state_v1'::regclass::oid as social_oid
  from pg_temp.tu_rehearsal_fingerprint f;
do $delivery_slot$
begin
  if exists(select 1 from pg_catalog.pg_prepared_statements where name='flowme_tu_rehearsal_delivery_v2')
    or nullif(current_setting('flowme.tu_rehearsal_delivery_v2',true),'') is not null then raise exception 'rehearsal delivery slot already in use';end if;
end;
$delivery_slot$;
create temp table tu_rehearsal_expected(path text primary key,route text not null);
insert into pg_temp.tu_rehearsal_expected values
  ('legacy_source','all'),('preview_answers_migration_replay','all'),('today_read','all'),('guard_tu004','all'),
  ('device_note_decisions','all'),('ledger_review','all'),('migration_backup_restore','all'),('legacy_return','all'),
  ('current_public_edition','all'),('flow_backup_restore','all'),('flow_owner_and_anon','all'),
  ('signed_migration_rpc','signed'),('signed_publication_rpc','signed'),
  ('unsigned_migration_internal','unsigned'),('unsigned_edition_fixture','unsigned');
-- Only these session-private sequence values cross the savepoint. The outer rollback removes every sequence.
create temp sequence tu_rehearsal_complete;
create temp sequence tu_rehearsal_key_us;
create temp sequence tu_rehearsal_social_us;
create temp sequence tu_rehearsal_forced_release_us;
create temp sequence tu_rehearsal_guard_us;
savepoint before_install;
create temp table tu_fixture_owners(id uuid primary key);
create temp table tu_fixture_signing(active boolean not null,skip_reason text,synthetic_key bytea not null);
insert into pg_temp.tu_fixture_signing values(false,null,extensions.gen_random_bytes(32));
create temp table tu_fixture_checks(path text primary key references pg_temp.tu_rehearsal_expected(path));
-- Installation itself can strongly lock existing TU tables from stage 3 (foreign keys and added account columns).
-- The two legacy Alpha singleton renames and the legacy account trigger are deferred until the synthetic cases.

-- Install 20261118132420_flowme_tu_stage2
-- Stage 2 extends only the private task-unit command functions. Apply separately after review.

create function flowme_private.tu_folder_name_stage2(raw text)
returns text language sql immutable strict security invoker set search_path = ''
as $name$
  select pg_catalog.lower(pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.normalize(raw,'NFC'),'[[:space:]]+',' ','g')));
$name$;
revoke all on function flowme_private.tu_folder_name_stage2(text) from public, anon, authenticated, service_role;

create function flowme_private.tu_folder_stage2(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $folder$
declare
  actor uuid := auth.uid();
  fid text := op->>'id';
  kind_name text := op->>'kind';
  n bigint := (mark->>'s')::bigint;
  f flowme_private.tu_folders_v1%rowtype;
  p jsonb := coalesce(op->'row',op->'value');
  props text[] := array['title','sort_key','color','icon','end_date','pinned','memo'];
  k text;
  g text;
  v jsonb;
  prev jsonb;
  marks jsonb := '{}';
  prior_marks jsonb; extra_marks jsonb; extension jsonb;
  affected bigint := 0;
  member_ids text[];
begin
  select x.* into f from flowme_private.tu_folders_v1 x where x.owner_id=actor and x.id=fid;
  if kind_name='folder.put' then
    if fid !~ '^folder-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then raise exception using errcode='TU001',message='id'; end if;
    if f.id is not null then raise exception using errcode='TU001',message='exists'; end if;
  elsif f.id is null then raise exception using errcode='TU001',message='folder-missing';
  end if;
  if kind_name in ('folder.put','folder.set') then
    prior_marks:=coalesce(f.groups,'{}')||coalesce(f.ext->'folderMarks','{}');
    if not flowme_private.tu_keys_internal_v1(p,case when kind_name='folder.put' then array['title','sort_key'] else '{}'::text[] end,props)
       or p='{}'::jsonb then raise exception using errcode='TU001',message='shape'; end if;
    if p ? 'title' and (not flowme_private.tu_text_internal_v1(p->'title',1,100) or p->>'title' ~ '[\r\n]'
       or flowme_private.tu_folder_name_stage2(p->>'title')='') then raise exception using errcode='TU001',message='shape'; end if;
    if p ? 'sort_key' then perform flowme_private.tu_value_internal_v1('order',pg_catalog.jsonb_build_object('sort_key',p->'sort_key')); end if;
    if p ? 'memo' then perform flowme_private.tu_value_internal_v1('memo',pg_catalog.jsonb_build_object('memo',p->'memo')); end if;
    if (p ? 'end_date' and not flowme_private.tu_date_internal_v1(p->'end_date'))
      or (p ? 'pinned' and pg_catalog.jsonb_typeof(p->'pinned') <> 'boolean')
      or (p->>'color' is not null and p->>'color' not in ('indigo','teal','green','amber','orange','pink','purple','slate'))
      or (p->>'icon' is not null and p->>'icon' not in ('folder','work','home','box','cake','gift','heart','star','book','pencil','fit','plane','cart','wallet','leaf','car','health','music','flag','people'))
      then raise exception using errcode='TU001',message='shape'; end if;
    if p ? 'title' and flowme_private.tu_folder_name_stage2(p->>'title') is distinct from flowme_private.tu_folder_name_stage2(f.title)
       and exists(select 1 from flowme_private.tu_folders_v1 x where x.owner_id=actor and x.id<>fid and x.deleted_at is null
         and flowme_private.tu_folder_name_stage2(x.title)=flowme_private.tu_folder_name_stage2(p->>'title'))
       then raise exception using errcode='TU001',message='folder-name'; end if;
    for k,v in select key,value from pg_catalog.jsonb_each(p) loop
      g:=case when k='sort_key' then 'order' else k end;
      prev:=case when k='memo' then coalesce(f.ext->'memo','null'::jsonb) else pg_catalog.to_jsonb(f)->k end;
      if kind_name='folder.set' and prev is not distinct from v then continue; end if;
      if (prior_marks->g->>'s')::bigint>(op->>'base')::bigint and prior_marks->g->>'d'<>mark->>'d'
         and (prior_marks->g->>'t')::bigint>(mark->>'t')::bigint then return '{"result":"kept-other"}'; end if;
      marks:=marks||pg_catalog.jsonb_build_object(g,mark);
    end loop;
    if kind_name='folder.set' and marks='{}' and f.deleted_at is null then return '{"result":"noop"}'; end if;
    extra_marks:=coalesce(f.ext->'folderMarks','{}')||(marks-array['title','order','memo']);
    marks:=marks-array['color','icon','pinned','end_date'];
    extension:=coalesce(f.ext,'{}')||case when p ? 'memo' then pg_catalog.jsonb_build_object('memo',p->'memo') else '{}'::jsonb end;
    if extra_marks<>'{}' then extension:=extension||pg_catalog.jsonb_build_object('folderMarks',extra_marks); end if;
    if kind_name='folder.put' then
      insert into flowme_private.tu_folders_v1(owner_id,id,title,sort_key,color,icon,end_date,pinned,ext,groups,seq)
        values(actor,fid,p->>'title',p->>'sort_key',p->>'color',p->>'icon',(p->>'end_date')::date,coalesce((p->>'pinned')::boolean,false),
          extension,marks,n);
    else
      if f.deleted_at is not null then
        affected:=coalesce((flowme_private.tu_folder_stage2(pg_catalog.jsonb_build_object('kind','folder.restore','id',fid),mark)->>'high')::bigint,n)-n;
      end if;
      update flowme_private.tu_folders_v1 x set
        (title,sort_key,color,icon,end_date,pinned)=(select r.title,r.sort_key,r.color,r.icon,r.end_date,r.pinned from pg_catalog.jsonb_populate_record(x,p-'memo') r),
        ext=extension,
        groups=x.groups||marks,deleted_at=null,delete_batch=null,seq=n,updated_at=pg_catalog.now() where x.owner_id=actor and x.id=fid;
    end if;
    return pg_catalog.jsonb_build_object('result',case when f.deleted_at is null then 'applied' else 'revived' end,'high',n+affected);
  end if;
  if kind_name='folder.delete' then
    if f.deleted_at is not null then return '{"result":"noop"}'; end if;
    with recursive included(id) as (
      select t.id from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.folder_id=fid and t.deleted_at is null
      union
      select c.id from included p join flowme_private.tu_tasks_v1 c on c.owner_id=actor and c.parent_id=p.id
        where (op->>'withTasks')::boolean and c.folder_id is null and c.deleted_at is null
    ) select pg_catalog.array_agg(i.id order by i.id collate pg_catalog."C") into member_ids from included i;
    if exists(select 1 from pg_catalog.jsonb_each(f.groups||coalesce(f.ext->'folderMarks','{}')) m where (m.value->>'s')::bigint>(op->>'base')::bigint and m.value->>'d'<>mark->>'d')
       or exists(select 1 from flowme_private.tu_tasks_v1 t, lateral pg_catalog.jsonb_each(t.groups) m
         where t.owner_id=actor and t.id=any(member_ids) and ((op->>'withTasks')::boolean or m.key='folder')
           and (m.value->>'s')::bigint>(op->>'base')::bigint and m.value->>'d'<>mark->>'d')
       then return '{"result":"kept-other"}'; end if;
    with members as (select id,pos from pg_catalog.unnest(member_ids) with ordinality as x(id,pos))
    update flowme_private.tu_tasks_v1 t set
      deleted_at=case when (op->>'withTasks')::boolean then pg_catalog.now() else null end,
      delete_batch=case when (op->>'withTasks')::boolean then op->>'deleteBatch' else null end,
      folder_id=case when (op->>'withTasks')::boolean then t.folder_id else null end,
      ext=case when (op->>'withTasks')::boolean then t.ext||pg_catalog.jsonb_build_object('deletedFolder',fid) else t.ext||pg_catalog.jsonb_build_object('detachedFolder',
        pg_catalog.jsonb_build_object('id',fid,'batch',op->>'deleteBatch','seq',n)) end,
      groups=case when (op->>'withTasks')::boolean then t.groups else t.groups||pg_catalog.jsonb_build_object('folder',mark) end,
      seq=n+m.pos,updated_at=pg_catalog.now() from members m where t.owner_id=actor and t.id=m.id;
    get diagnostics affected=row_count;
    update flowme_private.tu_folders_v1 x set deleted_at=pg_catalog.now(),delete_batch=op->>'deleteBatch',seq=n,updated_at=pg_catalog.now()
      where x.owner_id=actor and x.id=fid;
  else
    if f.deleted_at is null or (op ? 'deleteBatch' and op->>'deleteBatch'<>f.delete_batch) then return '{"result":"noop"}'; end if;
    with members as (select t.id,pg_catalog.row_number() over(order by t.id collate pg_catalog."C") as pos
      from flowme_private.tu_tasks_v1 t where t.owner_id=actor and ((t.ext->>'deletedFolder'=fid and t.deleted_at is not null and t.delete_batch=f.delete_batch)
        or (t.folder_id is null and t.deleted_at is null and t.ext->'detachedFolder'->>'id'=fid
          and t.ext->'detachedFolder'->>'batch'=f.delete_batch and t.ext->'detachedFolder'->'seq'=t.groups->'folder'->'s')))
    update flowme_private.tu_tasks_v1 t set
      ext=case when t.deleted_at is null then t.ext-'detachedFolder' else t.ext-'deletedFolder' end,
      groups=case when t.deleted_at is null then t.groups||pg_catalog.jsonb_build_object('folder',mark) else t.groups end,
      folder_id=case when t.deleted_at is null then fid else t.folder_id end,deleted_at=null,delete_batch=null,seq=n+m.pos,updated_at=pg_catalog.now()
      from members m where t.owner_id=actor and t.id=m.id;
    get diagnostics affected=row_count;
    update flowme_private.tu_folders_v1 x set deleted_at=null,delete_batch=null,seq=n,updated_at=pg_catalog.now() where x.owner_id=actor and x.id=fid;
  end if;
  return pg_catalog.jsonb_build_object('result','applied','high',n+affected);
end;
$folder$;
revoke all on function flowme_private.tu_folder_stage2(jsonb,jsonb) from public, anon, authenticated, service_role;

create function flowme_private.tu_progress_stage2(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $progress$
declare
  actor uuid:=auth.uid(); tid text:=op->>'id'; n bigint:=(mark->>'s')::bigint;
  day_key date; pct integer; now_ms bigint:=(mark->>'t')::bigint;
  task flowme_private.tu_tasks_v1%rowtype;
  rec flowme_private.tu_day_records_v1%rowtype;
  original flowme_private.tu_ops_v1%rowtype;
  done_values jsonb; prev jsonb; revived boolean; tombstone boolean:=false;
begin
  if not flowme_private.tu_uint_internal_v1(op->'percent') or (op->>'percent')::numeric>100
     or op->>'day' is null or not flowme_private.tu_date_internal_v1(op->'day') then raise exception using errcode='TU001',message='shape'; end if;
  day_key:=(op->>'day')::date; pct:=(op->>'percent')::integer;
  if day_key>(pg_catalog.now() at time zone 'UTC')::date+1 then raise exception using errcode='TU001',message='today'; end if;
  select t.* into task from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=tid;
  if not found then raise exception using errcode='TU001',message='missing'; end if;
  select r.* into rec from flowme_private.tu_day_records_v1 r where r.owner_id=actor and r.task_id=tid and r.day=day_key;
  if ((task.groups->'done'->>'s')::bigint>(op->>'base')::bigint and task.groups->'done'->>'d'<>mark->>'d'
      and (task.groups->'done'->>'t')::bigint>now_ms)
      or (rec.seq>(op->>'base')::bigint and rec.device_id<>mark->>'d' and rec.at_ms>now_ms) then return '{"result":"kept-other"}'; end if;
  prev:=pg_catalog.jsonb_build_object('day',day_key,'hadRecord',rec.task_id is not null and rec.deleted_at is null,
    'percent',case when rec.deleted_at is null then rec.percent end,
    'done',pg_catalog.jsonb_build_object('status',task.status,'percent',task.percent,'done_on',task.done_on));
  if op ? 'undoOf' then
    select o.* into original from flowme_private.tu_ops_v1 o join flowme_private.tu_accounts_v1 a on a.owner_id=o.owner_id and a.epoch=o.epoch
      where o.owner_id=actor and o.op_id=op->>'undoOf' and o.kind='record.put' and o.entity_id=tid and o.device_id=mark->>'d';
    if original.op_id is null or original.result not in ('applied','revived') or original.effect->>'day' is distinct from op->>'day'
       or original.effect ? 'undone_by' then raise exception using errcode='TU001',message='undo-missing'; end if;
    done_values:=original.effect->'done'; pct:=(original.effect->>'percent')::integer;
    tombstone:=not (original.effect->>'hadRecord')::boolean and rec.moved_unit is null and rec.memo is null and rec.do_time is null and rec.done_subtask_ids is null;
    update flowme_private.tu_ops_v1 o set effect=o.effect||pg_catalog.jsonb_build_object('undone_by',op->>'opId')
      where o.owner_id=actor and o.op_id=original.op_id;
  else
    done_values:=pg_catalog.jsonb_build_object('status',case when pct=100 then 'done' else 'open' end,'percent',pct,
      'done_on',case when pct=100 then day_key end);
  end if;
  revived:=flowme_private.tu_revive_internal_v1(tid,n);
  perform flowme_private.tu_write_internal_v1(tid,done_values,pg_catalog.jsonb_build_object('done',mark),n);
  insert into flowme_private.tu_day_records_v1(owner_id,task_id,day,percent,seq,at_ms,device_id,deleted_at)
    values(actor,tid,day_key,pct,n,now_ms,mark->>'d',case when tombstone then pg_catalog.now() end)
    on conflict (owner_id,task_id,day) do update set percent=excluded.percent,seq=n,at_ms=now_ms,device_id=mark->>'d',
      deleted_at=excluded.deleted_at,updated_at=pg_catalog.now();
  return pg_catalog.jsonb_build_object('result',case when revived then 'revived' else 'applied' end,'effect',prev);
end;
$progress$;
revoke all on function flowme_private.tu_progress_stage2(jsonb,jsonb) from public, anon, authenticated, service_role;

create function flowme_private.tu_both_stage2(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $both$
declare
  actor uuid:=auth.uid(); n bigint:=(mark->>'s')::bigint; alternative jsonb; draft jsonb; joined text;
  c flowme_private.tu_conflicts_v1%rowtype; t flowme_private.tu_tasks_v1%rowtype; created boolean:=false;
begin
  select x.* into c from flowme_private.tu_conflicts_v1 x where x.owner_id=actor and x.id=op->>'id';
  if not found or c.entity<>'task' then raise exception using errcode='TU001',message='conflict-missing'; end if;
  if c.resolved_at is not null then return '{"result":"noop"}'; end if;
  select x.* into t from flowme_private.tu_tasks_v1 x where x.owner_id=actor and x.id=c.entity_id;
  if not found then raise exception using errcode='TU001',message='missing'; end if;
  select e.v->'v' into alternative from pg_catalog.jsonb_array_elements(c.other) with ordinality as e(v,pos)
    where not(op ? 'otherDevice') or e.v->>'d'=op->>'otherDevice' order by (e.v->>'t')::bigint desc,e.pos limit 1;
  if alternative is null then raise exception using errcode='TU001',message='conflict-missing'; end if;
  alternative:=flowme_private.tu_value_internal_v1(c.grp,alternative);
  if c.grp='memo' then
    joined:=nullif(pg_catalog.concat_ws(E'\n\n',nullif(t.memo,''),nullif(alternative->>'memo','')),'');
    if pg_catalog.length(joined)>20000 then raise exception using errcode='TU001',message='limit'; end if;
    perform flowme_private.tu_write_internal_v1(t.id,pg_catalog.jsonb_build_object('memo',joined),pg_catalog.jsonb_build_object('memo',mark),n);
  elsif c.grp in ('title','when') then
    if op->>'copyId' is null then raise exception using errcode='TU001',message='id'; end if;
    draft:=pg_catalog.jsonb_build_object('title',t.title,'memo',t.memo,'parent_id',case when c.grp='when' then null else t.parent_id end,'folder_id',t.folder_id,
      'do_unit',t.do_unit,'do_date',t.do_date,'do_time',t.do_time,'sort_key',t.sort_key,'due_date',t.due_date)||alternative;
    perform flowme_private.tu_put_internal_v1(pg_catalog.jsonb_build_object('kind','task.put','id',op->>'copyId','row',draft),mark);
    update flowme_private.tu_tasks_v1 x set updated_at=pg_catalog.now(),seq=n where x.owner_id=actor and x.id=t.id;
    created:=true;
  else raise exception using errcode='TU001',message='shape'; end if;
  if op ? 'otherDevice' and pg_catalog.jsonb_array_length(c.other)>1 then
    update flowme_private.tu_conflicts_v1 x set other=(select pg_catalog.jsonb_agg(v order by pos)
      from pg_catalog.jsonb_array_elements(c.other) with ordinality as e(v,pos) where v->>'d'<>op->>'otherDevice'),
      kept=case when c.grp='memo' then pg_catalog.jsonb_build_object('memo',joined) else x.kept end,seq=n,updated_at=pg_catalog.now()
      where x.owner_id=actor and x.id=c.id;
  else
    update flowme_private.tu_conflicts_v1 x set resolution='both',resolved_at=pg_catalog.now(),resolved_by=mark->>'d',seq=n,updated_at=pg_catalog.now()
      where x.owner_id=actor and x.id=c.id;
  end if;
  return pg_catalog.jsonb_build_object('result','applied','createdTask',created);
end;
$both$;
revoke all on function flowme_private.tu_both_stage2(jsonb,jsonb) from public, anon, authenticated, service_role;

create function flowme_private.tu_reopen_stage2(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $reopen$
declare
  actor uuid:=auth.uid(); n bigint:=(mark->>'s')::bigint; prior jsonb; saved jsonb; original_seq bigint; copy_id text;
  c flowme_private.tu_conflicts_v1%rowtype; t flowme_private.tu_tasks_v1%rowtype;
begin
  select o.effect into prior from flowme_private.tu_ops_v1 o join flowme_private.tu_accounts_v1 a on a.owner_id=o.owner_id and a.epoch=o.epoch
    where o.owner_id=actor and o.op_id=op->>'undoOf' and o.kind='conflict.resolve' and o.entity_id=op->>'id'
      and o.result='applied' and o.device_id=mark->>'d';
  if prior->'before' is null or prior ? 'undone_by' then raise exception using errcode='TU001',message='undo-missing'; end if;
  saved:=prior->'before'; original_seq:=(prior->>'s')::bigint; copy_id:=prior->>'copyId';
  select x.* into c from flowme_private.tu_conflicts_v1 x where x.owner_id=actor and x.id=op->>'id';
  select x.* into t from flowme_private.tu_tasks_v1 x where x.owner_id=actor and x.id=saved->>'entity_id';
  if t.id is null then raise exception using errcode='TU001',message='missing'; end if;
  if c.seq is distinct from original_seq or t.deleted_at is not null or (t.groups->c.grp->>'s')::bigint>original_seq
    or exists(select 1 from flowme_private.tu_conflicts_v1 x where x.owner_id=actor and x.entity='task' and x.entity_id=t.id
      and x.grp=c.grp and x.id<>c.id and x.resolved_at is null) then return '{"result":"kept-other"}'; end if;
  if copy_id is not null then
    if not exists(select 1 from flowme_private.tu_tasks_v1 x where x.owner_id=actor and x.id=copy_id and x.seq=original_seq and x.deleted_at is null)
      or exists(select 1 from flowme_private.tu_tasks_v1 x where x.owner_id=actor and x.parent_id=copy_id and x.deleted_at is null)
      then return '{"result":"kept-other"}'; end if;
    update flowme_private.tu_tasks_v1 x set deleted_at=pg_catalog.now(),delete_batch=op->>'opId',seq=n,updated_at=pg_catalog.now()
      where x.owner_id=actor and x.id=copy_id;
  end if;
  perform flowme_private.tu_write_internal_v1(t.id,flowme_private.tu_value_internal_v1(c.grp,saved->'kept'),pg_catalog.jsonb_build_object(c.grp,mark),n);
  update flowme_private.tu_conflicts_v1 x set kept=saved->'kept',other=saved->'other',resolved_at=null,resolution=null,
    resolved_by=null,seq=n,updated_at=pg_catalog.now() where x.owner_id=actor and x.id=c.id;
  update flowme_private.tu_ops_v1 o set effect=o.effect||pg_catalog.jsonb_build_object('undone_by',op->>'opId')
    where o.owner_id=actor and o.op_id=op->>'undoOf';
  return '{"result":"applied"}';
end;
$reopen$;
revoke all on function flowme_private.tu_reopen_stage2(jsonb,jsonb) from public, anon, authenticated, service_role;

create or replace function flowme_private.tu_refs_internal_v1(task_id text, parent_ref text, folder_ref text)
returns void language plpgsql stable security invoker set search_path = ''
as $refs$
declare
  actor uuid := auth.uid();
  ancestor_count int;
  invalid_chain boolean;
begin
  if folder_ref is not null and not exists (
    select 1 from flowme_private.tu_folders_v1 f where f.owner_id = actor and f.id = folder_ref and f.deleted_at is null
  ) then raise exception using errcode = 'TU001', message = 'folder-missing'; end if;
  if parent_ref is null then return; end if;
  if parent_ref = task_id then raise exception using errcode = 'TU001', message = 'parent-cycle'; end if;
  with recursive ancestors(id, parent_id, depth) as (
    select t.id, t.parent_id, 1 from flowme_private.tu_tasks_v1 t where t.owner_id = actor and t.id = parent_ref
    union all
    select t.id, t.parent_id, a.depth + 1 from ancestors a
    join flowme_private.tu_tasks_v1 t on t.owner_id = actor and t.id = a.parent_id
    where a.depth < 64 and a.id <> task_id
  )
  select pg_catalog.count(*)::int, pg_catalog.bool_or(id = task_id or (depth = 64 and parent_id is not null))
    into ancestor_count, invalid_chain from ancestors;
  if ancestor_count = 0 then raise exception using errcode = 'TU001', message = 'parent-missing'; end if;
  if invalid_chain then raise exception using errcode = 'TU001', message = 'parent-cycle'; end if;
end;
$refs$;

create or replace function flowme_private.tu_revive_internal_v1(task_id text, new_seq bigint)
returns boolean language plpgsql volatile security invoker set search_path = ''
as $revive$
declare
  actor uuid := auth.uid();
  revived_count int;
begin
  -- An edited child may still be live while one of its ancestors is deleted.
  with recursive chain(id, parent_id) as (
    select t.id, t.parent_id from flowme_private.tu_tasks_v1 t where t.owner_id = actor and t.id = task_id
    union
    select p.id, p.parent_id from chain c
    join flowme_private.tu_tasks_v1 p on p.owner_id = actor and p.id = c.parent_id
  )
  update flowme_private.tu_tasks_v1 t set deleted_at = null, delete_batch = null, seq = new_seq,
    folder_id=case when exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=t.folder_id and f.deleted_at is not null)
      then null else t.folder_id end, updated_at = pg_catalog.now()
    where t.owner_id = actor and t.deleted_at is not null and t.id in (select c.id from chain c);
  get diagnostics revived_count = row_count;
  return revived_count > 0;
end;
$revive$;

create or replace function flowme_private.tu_resolve_internal_v1(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $resolve$
declare
  actor uuid := auth.uid();
  new_seq bigint := (mark->>'s')::bigint;
  chosen text := op->>'choose';
  conflict_row flowme_private.tu_conflicts_v1%rowtype;
  selected_value jsonb;
begin
  if chosen is null or chosen not in ('kept','other') then raise exception using errcode = 'TU001', message = 'shape'; end if;
  select c.* into conflict_row from flowme_private.tu_conflicts_v1 c where c.owner_id = actor and c.id = op->>'id';
  if not found then raise exception using errcode = 'TU001', message = 'conflict-missing'; end if;
  if conflict_row.resolved_at is not null then return '{"result":"noop"}'::jsonb; end if;
  if chosen = 'other' then
    select e.entry->'v' into selected_value from pg_catalog.jsonb_array_elements(conflict_row.other) with ordinality as e(entry, ord)
      where not(op ? 'otherDevice') or e.entry->>'d' = op->>'otherDevice'
      order by (e.entry->>'t')::bigint desc,
        e.ord asc limit 1;
    if selected_value is null then raise exception using errcode = 'TU001', message = 'conflict-missing'; end if;
    perform flowme_private.tu_write_internal_v1(conflict_row.entity_id,
      flowme_private.tu_value_internal_v1(conflict_row.grp, selected_value),
      pg_catalog.jsonb_build_object(conflict_row.grp, mark), new_seq);
  else
    update flowme_private.tu_tasks_v1 t set seq = new_seq, updated_at = pg_catalog.now()
      where t.owner_id = actor and t.id = conflict_row.entity_id;
  end if;
  update flowme_private.tu_conflicts_v1 c set resolved_at = pg_catalog.now(), resolution = chosen,
    resolved_by = mark->>'d', seq = new_seq, updated_at = pg_catalog.now()
    where c.owner_id = actor and c.id = conflict_row.id;
  return '{"result":"applied"}'::jsonb;
end;
$resolve$;

create or replace function flowme_private.tu_move_effect_internal_v1(op jsonb, mark jsonb, task flowme_private.tu_tasks_v1,
  target_when jsonb, original_effect jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $move$
declare
  actor uuid := auth.uid();
  new_seq bigint := (mark->>'s')::bigint;
  before_record jsonb;
  day_end date;
  today_value date := (op->>'today')::date;
  target_date date := (target_when->>'do_date')::date;
  previous jsonb := pg_catalog.jsonb_build_object('do_unit', task.do_unit, 'do_date', task.do_date,
    'do_time', task.do_time, 'sort_key', task.sort_key, 'first_date', task.first_date);
  patch jsonb;
  postponed boolean := false;
  count_after int := task.postpone_count;
begin
  if original_effect is not null then
    patch := original_effect->'prev';
    if original_effect->'postponed' = 'true'::jsonb then
      count_after := greatest(0, count_after - 1);
      -- Only the placement belongs to the move. A peer may have since recorded progress for this day.
      before_record:=original_effect->'record_prev';
      update flowme_private.tu_day_records_v1 r set moved_to=(before_record->>'moved_to')::date,
        moved_unit=before_record->>'moved_unit',late_days=(before_record->>'late_days')::integer,
        deleted_at=case when (before_record='null'::jsonb or before_record->>'deleted_at' is not null)
          and r.percent is null and r.memo is null and r.do_time is null and r.done_subtask_ids is null then pg_catalog.now() else null end,
        updated_at=pg_catalog.now(),seq=new_seq where r.owner_id=actor and r.task_id=task.id and r.day=(patch->>'do_date')::date;
    end if;
    update flowme_private.tu_ops_v1 o set effect = o.effect || pg_catalog.jsonb_build_object('undone_by', op->>'opId')
      where o.owner_id = actor and o.op_id = op->>'undoOf';
  else
    patch := target_when || pg_catalog.jsonb_build_object('sort_key', op->>'sort_key',
      'first_date', coalesce(task.first_date, target_date));
    if task.do_unit <> 'none' and task.do_date <= today_value
       and (task.do_date is distinct from target_date or task.do_unit <> target_when->>'do_unit') then
      postponed := true;
      count_after := count_after + 1;
      day_end := case task.do_unit when 'week' then task.do_date + 6
        when 'month' then (task.do_date + interval '1 month' - interval '1 day')::date
        when 'year' then pg_catalog.make_date(extract(year from task.do_date)::int, 12, 31)
        else task.do_date end;
      select pg_catalog.to_jsonb(r) - 'owner_id' into before_record from flowme_private.tu_day_records_v1 r
        where r.owner_id = actor and r.task_id = task.id and r.day = task.do_date;
      insert into flowme_private.tu_day_records_v1 as r (owner_id,task_id,day,moved_to,moved_unit,late_days,at_ms,device_id,seq)
        values (actor,task.id,task.do_date,target_date,target_when->>'do_unit',
          case when day_end < today_value then today_value - day_end end,(mark->>'t')::bigint,mark->>'d',new_seq)
        on conflict (owner_id, task_id, day) do update set moved_to = excluded.moved_to, moved_unit = excluded.moved_unit,
          late_days = excluded.late_days, at_ms = excluded.at_ms, device_id = excluded.device_id,
          seq = excluded.seq, deleted_at = null, updated_at = pg_catalog.now() where r.owner_id = actor;
    end if;
  end if;
  return pg_catalog.jsonb_build_object('patch', patch || pg_catalog.jsonb_build_object('postpone_count', count_after),
    'effect', pg_catalog.jsonb_build_object('prev', previous, 'postponed', postponed, 'record_prev', before_record));
end;
$move$;

create or replace function flowme_private.tu_edit_internal_v1(op jsonb, mark jsonb, task flowme_private.tu_tasks_v1)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $edit$
declare
  actor uuid := auth.uid();
  new_seq bigint := (mark->>'s')::bigint;
  is_move boolean := op->>'kind' = 'task.move';
  group_name text := case when is_move then 'when' else op->>'group' end;
  last_mark jsonb := task.groups->group_name;
  other_device boolean := last_mark->>'d' is distinct from mark->>'d';
  concurrent_edit boolean := other_device and coalesce((last_mark->>'s')::bigint > (op->'base')::bigint, false);
  proposed jsonb;
  current_value jsonb;
  open_id text;
  was_revived boolean;
  original_effect jsonb;
  movement jsonb;
  patch jsonb;
  marks jsonb;
  answer jsonb;
begin
  if is_move then
    if op->>'today' is null or not flowme_private.tu_date_internal_v1(op->'today') then
      raise exception using errcode = 'TU001', message = 'today';
    end if;
    if (op->>'today')::date > (pg_catalog.now() at time zone 'utc')::date + 1 then
      raise exception using errcode = 'TU001', message = 'today';
    end if;
    proposed := flowme_private.tu_value_internal_v1('when', op->'to');
    perform flowme_private.tu_value_internal_v1('order', pg_catalog.jsonb_build_object('sort_key', op->'sort_key'));
  else
    if group_name is null or group_name not in ('title','memo','done','due','folder','order','notify','parent') then
      raise exception using errcode = 'TU001', message = 'shape';
    end if;
    proposed := flowme_private.tu_value_internal_v1(group_name, op->'value');
    if group_name in ('folder','parent') then
      perform flowme_private.tu_refs_internal_v1(task.id, proposed->>'parent_id', proposed->>'folder_id');
    end if;
  end if;
  was_revived := flowme_private.tu_revive_internal_v1(task.id, new_seq);
  if op ? 'undoOf' then
    select o.effect into original_effect from flowme_private.tu_ops_v1 o where o.owner_id = actor
      and o.device_id=mark->>'d' and o.epoch=(select a.epoch from flowme_private.tu_accounts_v1 a where a.owner_id=actor)
      and o.op_id = op->>'undoOf' and o.kind = 'task.move' and o.entity_id = task.id
      and o.result in ('applied','revived') and o.effect ? 'prev' and o.effect->>'undone_by' is null;
    if not found then raise exception using errcode = 'TU001', message = 'undo-missing'; end if;
    proposed := (original_effect->'prev') - array['sort_key','first_date'];
  end if;
  select pg_catalog.jsonb_object_agg(k, pg_catalog.to_jsonb(task)->k) into current_value
    from pg_catalog.jsonb_object_keys(proposed) as keys(k);
  if original_effect is null and proposed = current_value and (not is_move or task.sort_key = op->>'sort_key') then
    if is_move and was_revived then
      -- Undo restores the original placement. Revival itself never gets undone by a move.
      return pg_catalog.jsonb_build_object('result', 'revived', 'effect', pg_catalog.jsonb_build_object(
        'prev', current_value || pg_catalog.jsonb_build_object('sort_key', task.sort_key, 'first_date', task.first_date),
        'postponed', false, 'record_prev', null));
    end if;
    return pg_catalog.jsonb_build_object('result', case when was_revived then 'revived' else 'noop' end);
  end if;
  select c.id into open_id from flowme_private.tu_conflicts_v1 c where c.owner_id = actor and c.entity = 'task'
    and c.entity_id = task.id and c.grp = group_name and c.resolved_at is null;
  if (open_id is not null and other_device) or (concurrent_edit and group_name in ('title','memo','when')) then
    return flowme_private.tu_conflict_internal_v1(task.id, group_name, open_id, current_value, proposed, mark);
  end if;
  if concurrent_edit and (mark->>'t')::bigint < (last_mark->>'t')::bigint then
    return '{"result":"kept-other"}'::jsonb;
  end if;
  patch := proposed;
  marks := pg_catalog.jsonb_build_object(group_name, mark);
  if is_move or group_name = 'parent' then marks := marks || pg_catalog.jsonb_build_object('order', mark); end if;
  answer := pg_catalog.jsonb_build_object('result', case when was_revived then 'revived' else 'applied' end);
  if is_move then
    movement := flowme_private.tu_move_effect_internal_v1(op, mark, task, proposed, original_effect);
    patch := movement->'patch';
    if original_effect is null then answer := answer || pg_catalog.jsonb_build_object('effect', movement->'effect'); end if;
  end if;
  perform flowme_private.tu_write_internal_v1(task.id, patch, marks, new_seq);
  if open_id is not null then
    update flowme_private.tu_conflicts_v1 c set kept = proposed, seq = new_seq, updated_at = pg_catalog.now()
      where c.owner_id = actor and c.id = open_id and c.resolved_at is null;
  end if;
  return answer;
end;
$edit$;

create or replace function flowme_private.tu_put_internal_v1(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $put$
declare
  actor uuid := auth.uid();
  task_id text := op->>'id';
  row_value jsonb := op->'row';
  is_folder boolean := op->>'kind' = 'folder.put';
  id_pattern text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  marks jsonb := pg_catalog.jsonb_build_object('title', mark, 'order', mark);
  when_value jsonb;
  grp text;
  field_name text;
begin
  if task_id !~ ((case when is_folder then '^folder-' else '^task-' end) || id_pattern) then
    raise exception using errcode = 'TU001', message = 'id';
  end if;
  if is_folder then
    if exists (select 1 from flowme_private.tu_folders_v1 f where f.owner_id = actor and f.id = task_id) then
      raise exception using errcode = 'TU001', message = 'exists';
    end if;
    if not flowme_private.tu_keys_internal_v1(row_value, array['title','sort_key'])
       or not flowme_private.tu_text_internal_v1(row_value->'title', 1, 100)
       or row_value->>'title' ~ '[\r\n]' then
      raise exception using errcode = 'TU001', message = 'shape';
    end if;
    perform flowme_private.tu_value_internal_v1('order', pg_catalog.jsonb_build_object('sort_key', row_value->'sort_key'));
    insert into flowme_private.tu_folders_v1 (owner_id, id, title, sort_key, groups, seq)
      values (actor, task_id, row_value->>'title', row_value->>'sort_key', marks, (mark->>'s')::bigint);
  else
    if exists (select 1 from flowme_private.tu_tasks_v1 t where t.owner_id = actor and t.id = task_id) then
      raise exception using errcode = 'TU001', message = 'exists';
    end if;
    if not flowme_private.tu_keys_internal_v1(row_value, array['title','do_unit','sort_key'],
        array['memo','parent_id','folder_id','do_date','do_time','due_date']) then
      raise exception using errcode = 'TU001', message = 'shape';
    end if;
    perform flowme_private.tu_value_internal_v1('title', pg_catalog.jsonb_build_object('title', row_value->'title'));
    perform flowme_private.tu_value_internal_v1('parent', pg_catalog.jsonb_build_object('parent_id',row_value->'parent_id','sort_key',row_value->'sort_key'));
    when_value := flowme_private.tu_value_internal_v1('when', pg_catalog.jsonb_build_object(
      'do_unit', row_value->'do_unit', 'do_date', row_value->'do_date', 'do_time', row_value->'do_time'));
    marks := marks || pg_catalog.jsonb_build_object('when', mark);
    foreach grp in array array['memo','due','folder','parent'] loop
      field_name := case grp when 'due' then 'due_date' when 'folder' then 'folder_id' when 'parent' then 'parent_id' else 'memo' end;
      if row_value->>field_name is not null then
        if grp <> 'parent' then perform flowme_private.tu_value_internal_v1(grp,
          pg_catalog.jsonb_build_object(field_name,row_value->field_name)); end if;
        marks := marks || pg_catalog.jsonb_build_object(grp, mark);
      end if;
    end loop;
    -- A newly created child inherits its placement, including legacy queued creates.
    if row_value->>'parent_id' is not null then
      row_value:=row_value||'{"folder_id":null,"do_unit":"none","do_date":null,"do_time":null}'::jsonb;
      when_value:='{"do_unit":"none","do_date":null,"do_time":null}'::jsonb;
      marks:=marks-'folder';
    end if;
    perform flowme_private.tu_refs_internal_v1(task_id, row_value->>'parent_id', row_value->>'folder_id');
    insert into flowme_private.tu_tasks_v1 (owner_id,id,title,memo,parent_id,folder_id,do_unit,do_date,do_time,
        due_date,sort_key,first_date,status,percent,groups,seq)
      values (actor, task_id, row_value->>'title', row_value->>'memo', row_value->>'parent_id', row_value->>'folder_id',
        when_value->>'do_unit', (when_value->>'do_date')::date, (when_value->>'do_time')::time,
        (row_value->>'due_date')::date, row_value->>'sort_key', (when_value->>'do_date')::date,
        'open', 0, marks, (mark->>'s')::bigint);
  end if;
  return '{"result":"applied"}'::jsonb;
end;
$put$;

create or replace function flowme_private.tu_operation_internal_v1(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $operation$
declare
  actor uuid := auth.uid();
  kind_name text := op->>'kind';
  required text[] := array['opId','kind','id','at'];
  optional text[] := '{}';
  before_conflict jsonb; answer jsonb;
  task flowme_private.tu_tasks_v1%rowtype;
  new_seq bigint := (mark->>'s')::bigint;
begin
  case kind_name
    when 'task.put','folder.put' then required := required || array['row'];
    when 'folder.set' then required:=required||array['base','value'];
    when 'folder.delete' then required:=required||array['base','withTasks','deleteBatch'];
    when 'folder.restore' then optional:=array['deleteBatch'];
    when 'record.put' then required:=required||array['base','day','percent']; optional:=array['undoOf'];
    when 'conflict.reopen' then required:=required||array['undoOf'];
    when 'task.set' then required := required || array['base','group','value'];
    when 'task.move' then required := required || array['base','today','to','sort_key']; optional := array['undoOf'];
    when 'task.delete' then required := required || array['base','deleteBatch'];
    when 'task.restore' then null;
    when 'conflict.resolve' then required := required || array['choose']; optional := array['otherDevice','copyId'];
    else raise exception using errcode = 'TU001', message = 'shape';
  end case;
  if not flowme_private.tu_keys_internal_v1(op, required, optional)
     or not flowme_private.tu_millis_internal_v1(op->'at')
     or (op ? 'base' and not flowme_private.tu_uint_internal_v1(op->'base'))
     or (op ? 'otherDevice' and not flowme_private.tu_text_internal_v1(op->'otherDevice',1,64))
     or (op ? 'undoOf' and not flowme_private.tu_text_internal_v1(op->'undoOf',1,160))
     or (op ? 'deleteBatch' and not flowme_private.tu_text_internal_v1(op->'deleteBatch',1,160)) then
    raise exception using errcode = 'TU001', message = 'shape';
  end if;
  if not flowme_private.tu_text_internal_v1(op->'id',1,160) then raise exception using errcode = 'TU001', message = 'id'; end if;
  if kind_name='folder.delete' and pg_catalog.jsonb_typeof(op->'withTasks') is distinct from 'boolean' then raise exception using errcode='TU001',message='shape'; end if;
  if op ? 'copyId' and (not flowme_private.tu_text_internal_v1(op->'copyId',1,160) or op->>'choose'<>'both') then raise exception using errcode='TU001',message='shape'; end if;
  if kind_name in ('folder.put','folder.set','folder.delete','folder.restore') then return flowme_private.tu_folder_stage2(op,mark); end if;
  if kind_name='record.put' then return flowme_private.tu_progress_stage2(op,mark); end if;
  if kind_name='conflict.reopen' then return flowme_private.tu_reopen_stage2(op,mark); end if;
  if kind_name='conflict.resolve' then
    select pg_catalog.to_jsonb(c)-'owner_id' into before_conflict from flowme_private.tu_conflicts_v1 c where c.owner_id=actor and c.id=op->>'id';
    answer:=case when op->>'choose'='both' then flowme_private.tu_both_stage2(op,mark) else flowme_private.tu_resolve_internal_v1(op,mark) end;
    if answer->>'result'='applied' then
      answer:=answer||pg_catalog.jsonb_build_object('effect',pg_catalog.jsonb_build_object('before',before_conflict,'s',new_seq,
        'copyId',case when answer->'createdTask'='true'::jsonb then op->>'copyId' end));
    end if;
    return answer;
  end if;
  if kind_name='task.put' then return flowme_private.tu_put_internal_v1(op,mark); end if;
  select t.* into task from flowme_private.tu_tasks_v1 t where t.owner_id = actor and t.id = op->>'id';
  if not found then raise exception using errcode = 'TU001', message = 'missing'; end if;
  if kind_name in ('task.set','task.move') then return flowme_private.tu_edit_internal_v1(op,mark,task); end if;
  if kind_name = 'task.restore' then
    if task.deleted_at is null then return '{"result":"noop"}'::jsonb; end if;
    perform flowme_private.tu_revive_internal_v1(task.id, new_seq);
  else
    if task.deleted_at is not null then return '{"result":"noop"}'::jsonb; end if;
    if exists (select 1 from pg_catalog.jsonb_each(task.groups) g
      where (g.value->>'s')::bigint > (op->'base')::bigint and g.value->>'d' <> mark->>'d') then
      return '{"result":"kept-other"}'::jsonb;
    end if;
    update flowme_private.tu_tasks_v1 t set deleted_at = pg_catalog.now(), delete_batch = op->>'deleteBatch',
      updated_at = pg_catalog.now(), seq = new_seq where t.owner_id = actor and t.id = task.id;
  end if;
  return '{"result":"applied"}'::jsonb;
end;
$operation$;

create or replace function flowme_private.tu_apply_v1(batch_text text, proof text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $tu_apply$
declare
  actor uuid := auth.uid();
  batch jsonb;
  command jsonb;
  op jsonb;
  op_count int := 0;
  op_ids text[] := '{}';
  logged_rejection boolean := false;
  signing_key bytea;
  account flowme_private.tu_accounts_v1%rowtype;
  stored flowme_private.tu_ops_v1%rowtype;
  current_seq bigint;
  seq_at_start bigint;
  now_ms bigint;
  task_count bigint;
  folder_count bigint;
  tasks_at_start bigint;
  folders_at_start bigint;
  result_name text;
  reason_name text;
  effect_value jsonb;
  outcome jsonb;
  command_results jsonb;
  all_results jsonb := '[]'::jsonb;
  page jsonb;
begin
  if actor is null or flowme_private.live_session_v1() is not true then
    return '{"ok":false,"reason":"unauthenticated"}'::jsonb;
  end if;
  if batch_text is null or pg_catalog.octet_length(batch_text) > 1000000 or proof is null or proof !~ '^[0-9a-f]{64}$' then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  begin
    batch := batch_text::jsonb;
  exception when data_exception then return '{"ok":false,"reason":"invalid"}'::jsonb;
  end;
  if not flowme_private.tu_keys_internal_v1(batch, array['schema','epoch','deviceId','batchId','cursor','commands'])
     or batch->>'schema' is distinct from 'flowme-tu-batch/1'
     or not flowme_private.tu_uint_internal_v1(batch->'epoch')
     or not flowme_private.tu_uint_internal_v1(batch->'cursor')
     or not flowme_private.tu_text_internal_v1(batch->'deviceId',1,64)
     or not flowme_private.tu_text_internal_v1(batch->'batchId',1,160)
     or pg_catalog.jsonb_typeof(batch->'commands') is distinct from 'array' then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  if pg_catalog.jsonb_array_length(batch->'commands') not between 1 and 200 then return '{"ok":false,"reason":"invalid"}'::jsonb; end if;
  for command in select item from pg_catalog.jsonb_array_elements(batch->'commands') as entries(item) loop
    if not flowme_private.tu_keys_internal_v1(command, array['cmdId','ops'])
       or not flowme_private.tu_text_internal_v1(command->'cmdId',1,160)
       or pg_catalog.jsonb_typeof(command->'ops') is distinct from 'array' then
      return '{"ok":false,"reason":"invalid"}'::jsonb;
    end if;
    if pg_catalog.jsonb_array_length(command->'ops') = 0 then return '{"ok":false,"reason":"invalid"}'::jsonb; end if;
    op_count := op_count + pg_catalog.jsonb_array_length(command->'ops');
    if op_count > 500 then return '{"ok":false,"reason":"invalid"}'::jsonb; end if;
    for op in select item from pg_catalog.jsonb_array_elements(command->'ops') as entries(item) loop
      -- A command rejection must itself be recordable and identifiable on replay.
      if not flowme_private.tu_text_internal_v1(op->'opId',1,160) or pg_catalog.jsonb_typeof(op->'kind') is distinct from 'string' then
        return '{"ok":false,"reason":"invalid"}'::jsonb;
      end if;
      op_ids := pg_catalog.array_append(op_ids, op->>'opId');
    end loop;
  end loop;
  if op_count <> (select pg_catalog.count(distinct id collate pg_catalog."C") from pg_catalog.unnest(op_ids) id) then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  select secret_key into signing_key from flowme_private.alpha_command_signing_keys_v1 where id;
  if signing_key is null then return '{"ok":false,"reason":"unavailable"}'::jsonb; end if;
  if proof <> pg_catalog.encode(extensions.hmac(pg_catalog.convert_to(
      actor::text || E'\n' || 'flowme-tu-batch/1' || E'\n' || batch_text,'UTF8'), signing_key, 'sha256'),'hex') then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  select a.* into account from flowme_private.tu_accounts_v1 a where a.owner_id = actor for update;
  if not found or account.state <> 'moved' then return '{"ok":false,"reason":"not-enabled"}'::jsonb; end if;
  if flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}'::jsonb; end if;
  if (batch->'epoch')::numeric <> account.epoch then return '{"ok":false,"reason":"epoch-mismatch"}'::jsonb; end if;
  current_seq := account.seq;
  now_ms := pg_catalog.floor(extract(epoch from pg_catalog.clock_timestamp()) * 1000)::bigint;
  for command in select item from pg_catalog.jsonb_array_elements(batch->'commands') as entries(item) loop
    seq_at_start := current_seq;
    tasks_at_start := task_count;
    folders_at_start := folder_count;
    command_results := '[]'::jsonb;
    begin
      for op in select item from pg_catalog.jsonb_array_elements(command->'ops') as entries(item) loop
        select o.* into stored from flowme_private.tu_ops_v1 o where o.owner_id = actor and o.op_id = op->>'opId';
        if found then
          if stored.payload <> op then raise exception using errcode = 'TU001', message = 'idempotency-conflict'; end if;
          result_name := stored.result;
          effect_value := stored.effect;
          if result_name='rejected' then raise exception using errcode='TU001',message=coalesce(effect_value->>'reason','internal'); end if;
        else
          current_seq := current_seq + 1;
          if not flowme_private.tu_millis_internal_v1(op->'at') then raise exception using errcode = 'TU001', message = 'shape'; end if;
          outcome := flowme_private.tu_operation_internal_v1(op, pg_catalog.jsonb_build_object(
            's', current_seq, 't', least((op->'at')::bigint, now_ms), 'd', batch->>'deviceId'));
          -- Cascading folder membership changes occupy separate cursors so pull pages stay bounded.
          current_seq:=greatest(current_seq,(outcome->>'high')::bigint);
          result_name := outcome->>'result';
          effect_value := outcome->'effect';
          -- Count once per entity type in a batch. The account lock serializes quota checks.
          if op->>'kind' = 'task.put' or outcome->'createdTask' = 'true'::jsonb then
            if task_count is null then select pg_catalog.count(*) into task_count from flowme_private.tu_tasks_v1 t where t.owner_id = actor;
            else task_count := task_count + 1; end if;
            if task_count > 50000 then raise exception using errcode = 'TU001', message = 'limit'; end if;
          elsif op->>'kind' = 'folder.put' then
            if folder_count is null then select pg_catalog.count(*) into folder_count from flowme_private.tu_folders_v1 f where f.owner_id = actor;
            else folder_count := folder_count + 1; end if;
            if folder_count > 1000 then raise exception using errcode = 'TU001', message = 'limit'; end if;
          end if;
          insert into flowme_private.tu_ops_v1 (owner_id,op_id,cmd_id,batch_id,epoch,seq,device_id,kind,entity_id,payload,result,effect,client_at)
            values (actor,op->>'opId',command->>'cmdId',batch->>'batchId',account.epoch,current_seq,batch->>'deviceId',
              op->>'kind',op->>'id',op,result_name,effect_value,pg_catalog.to_timestamp((op->'at')::double precision / 1000));
        end if;
        command_results := command_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
          'opId',op->>'opId','result',result_name,'reason',effect_value->>'reason','conflictId',effect_value->>'conflictId')));
      end loop;
    exception when others then
      -- The subtransaction rolled back its writes. PL/pgSQL variables still hold the attempted values.
      if sqlstate <> 'TU001' then raise log 'flowme tu_apply command SQLSTATE %', sqlstate; end if;
      current_seq := seq_at_start;
      task_count := tasks_at_start;
      folder_count := folders_at_start;
      command_results := '[]'::jsonb;
      reason_name := case when sqlstate = 'TU001' then sqlerrm else 'internal' end;
      for op in select item from pg_catalog.jsonb_array_elements(command->'ops') as entries(item) loop
        insert into flowme_private.tu_ops_v1 (owner_id,op_id,cmd_id,batch_id,epoch,seq,device_id,kind,entity_id,payload,result,effect,client_at)
          values (actor,op->>'opId',command->>'cmdId',batch->>'batchId',account.epoch,seq_at_start,batch->>'deviceId',
            op->>'kind',op->>'id',op,'rejected',pg_catalog.jsonb_build_object('reason',reason_name),
            case when flowme_private.tu_millis_internal_v1(op->'at') then pg_catalog.to_timestamp((op->'at')::double precision / 1000) end)
          on conflict (owner_id,op_id) do nothing;
        if found then logged_rejection := true; end if;
        command_results := command_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'opId',op->>'opId','result','rejected','reason',reason_name));
      end loop;
    end;
    all_results := all_results || command_results;
  end loop;
  -- A new rejection writes a receipt without consuming a sequence number. Exact replays write neither.
  update flowme_private.tu_accounts_v1 a set seq = current_seq, updated_at = pg_catalog.now()
    where a.owner_id = actor and (a.seq <> current_seq or logged_rejection);
  page := flowme_private.tu_page_internal_v1((batch->'cursor')::bigint, current_seq, 500, true);
  return pg_catalog.jsonb_build_object('ok',true,'value',pg_catalog.jsonb_build_object(
    'epoch',account.epoch,'seq',current_seq,'results',all_results,'changed',page->'rows',
    'pullNeeded',page->'rows' = 'null'::jsonb,'conflicts',page->'conflicts'));
exception when others then
  raise log 'flowme tu_apply SQLSTATE %', sqlstate;
  return '{"ok":false,"reason":"unavailable"}'::jsonb;
end;
 $tu_apply$;


-- End 20261118132420_flowme_tu_stage2
-- Install 20261118135916_flowme_tu_stage3
-- Stage 3. Repeat templates, touched occurrences, day notes and account preferences.

create table flowme_private.tu_repeats_v1 (
  owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade,
  id text not null, folder_id text, title text not null check(length(title) between 1 and 2000 and title !~ '[\r\n]'),
  memo text check(length(memo)<=20000), "time" time, checklist jsonb not null check(jsonb_typeof(checklist)='array'),
  rule jsonb not null, start_date date not null, ends jsonb not null, stopped_on date, prev_repeat_id text, notify_off boolean not null,
  origin jsonb, ext jsonb not null default '{}', groups jsonb not null default '{}', delete_batch text, seq bigint not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz, primary key(owner_id,id), foreign key(owner_id,folder_id) references flowme_private.tu_folders_v1(owner_id,id) on delete set null (folder_id)
);
create index tu_repeats_v1_seq on flowme_private.tu_repeats_v1(owner_id,seq);
alter table flowme_private.tu_repeats_v1 enable row level security;
alter table flowme_private.tu_repeats_v1 force row level security;
revoke all on table flowme_private.tu_repeats_v1 from public, anon, authenticated, service_role;

create table flowme_private.tu_occurrences_v1 (
  owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade, repeat_id text not null, day date not null, status text not null check(status in ('open','done','skipped','detached')),
  percent smallint not null check(percent between 0 and 100), "time" time, title_snapshot text not null check(length(title_snapshot) between 1 and 2000),
  done_on date, done_item_ids jsonb not null check(jsonb_typeof(done_item_ids)='array'), detached_task_id text, memo text check(length(memo)<=20000),
  ext jsonb not null default '{}', at_ms bigint not null, device_id text not null,
  seq bigint not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz, primary key(owner_id,repeat_id,day),check((status='detached')=(detached_task_id is not null)), check(status<>'done' or percent=100)
);
create index tu_occurrences_v1_seq on flowme_private.tu_occurrences_v1(owner_id,seq);
alter table flowme_private.tu_occurrences_v1 enable row level security;
alter table flowme_private.tu_occurrences_v1 force row level security;
revoke all on table flowme_private.tu_occurrences_v1 from public, anon, authenticated, service_role;

create table flowme_private.tu_day_memos_v1 (
  owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade, id text not null, day date, folder_id text, body text not null check(length(body)<=20000),
  sort_key text collate "C" not null check(length(sort_key) between 1 and 200), origin jsonb, ext jsonb not null default '{}', groups jsonb not null default '{}', delete_batch text, seq bigint not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz, primary key(owner_id,id), foreign key(owner_id,folder_id) references flowme_private.tu_folders_v1(owner_id,id) on delete set null (folder_id)
);
create index tu_day_memos_v1_seq on flowme_private.tu_day_memos_v1(owner_id,seq);
alter table flowme_private.tu_day_memos_v1 enable row level security;
alter table flowme_private.tu_day_memos_v1 force row level security;
revoke all on table flowme_private.tu_day_memos_v1 from public, anon, authenticated, service_role;

alter table flowme_private.tu_accounts_v1 add column settings_seq bigint not null default 0, add column settings_at timestamptz;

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
      'dayRecords', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) - 'owner_id' order by r.seq, r.task_id collate pg_catalog."C", r.day)
        from flowme_private.tu_day_records_v1 r where r.owner_id = actor and r.seq > cursor_seq and r.seq <= next_seq), '[]'::jsonb)
,
      'repeats', coalesce((select jsonb_agg(to_jsonb(x)-'owner_id' order by x.seq) from flowme_private.tu_repeats_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
      'occurrences', coalesce((select jsonb_agg(to_jsonb(x)-'owner_id' order by x.seq) from flowme_private.tu_occurrences_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
      'dayMemos', coalesce((select jsonb_agg(to_jsonb(x)-'owner_id' order by x.seq) from flowme_private.tu_day_memos_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
      'preferences',coalesce((select jsonb_agg(jsonb_build_object('id','account','seq',a.settings_seq,'updated_at',a.settings_at,'settings',a.settings)) from flowme_private.tu_accounts_v1 a where a.owner_id=actor and a.settings_seq>cursor_seq and a.settings_seq<=next_seq),'[]'::jsonb)
    ) into rows_value;
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) - 'owner_id' order by c.seq, c.id collate pg_catalog."C"), '[]'::jsonb)
    into conflicts_value from flowme_private.tu_conflicts_v1 c where c.owner_id = actor and c.resolved_at is null;
  return pg_catalog.jsonb_build_object('rows', rows_value, 'next', next_seq, 'conflicts', conflicts_value);
end;
$page$;

create function flowme_private.tu_read_stage3(k text, rid text)
returns jsonb language plpgsql stable security invoker set search_path = ''
as $body$
declare actor uuid:=auth.uid(); found_row jsonb;
begin
  case k
  when 'repeat' then select to_jsonb(t)-'owner_id' into found_row from flowme_private.tu_repeats_v1 t where t.owner_id=actor and t.id=rid;
  when 'occurrence' then select to_jsonb(t)-'owner_id' into found_row from flowme_private.tu_occurrences_v1 t where t.owner_id=actor and t.repeat_id=split_part(rid,'|',1) and t.day=split_part(rid,'|',2)::date;
  when 'dayMemo' then select to_jsonb(t)-'owner_id' into found_row from flowme_private.tu_day_memos_v1 t where t.owner_id=actor and t.id=rid;
  when 'preferences' then select jsonb_build_object('id','account','settings',a.settings,'seq',a.settings_seq,'updated_at',coalesce(a.settings_at,a.created_at))
    into found_row from flowme_private.tu_accounts_v1 a where a.owner_id=actor;
  else raise exception using errcode='TU001',message='shape';
  end case;
  return found_row;
end;
$body$;
revoke all on function flowme_private.tu_read_stage3(text,text) from public, anon, authenticated, service_role;

create function flowme_private.tu_write_stage3(k text, v jsonb)
returns void language plpgsql volatile security invoker set search_path = ''
as $body$
declare actor uuid:=auth.uid();
begin
  case k
  when 'repeat' then
    insert into flowme_private.tu_repeats_v1 select r.* from jsonb_populate_record(null::flowme_private.tu_repeats_v1, v||jsonb_build_object('owner_id',actor)) r
      on conflict (owner_id,id) do update set "folder_id"=excluded."folder_id", "title"=excluded."title", "memo"=excluded."memo", "time"=excluded."time", "checklist"=excluded."checklist", "rule"=excluded."rule", "start_date"=excluded."start_date", "ends"=excluded."ends", "stopped_on"=excluded."stopped_on", "prev_repeat_id"=excluded."prev_repeat_id", "notify_off"=excluded."notify_off", "origin"=excluded."origin", "ext"=excluded."ext", "groups"=excluded."groups", "delete_batch"=excluded."delete_batch", "seq"=excluded."seq", "created_at"=excluded."created_at", "updated_at"=excluded."updated_at", "deleted_at"=excluded."deleted_at";
  when 'occurrence' then
    insert into flowme_private.tu_occurrences_v1 select r.* from jsonb_populate_record(null::flowme_private.tu_occurrences_v1, v||jsonb_build_object('owner_id',actor)) r
      on conflict (owner_id,repeat_id,day) do update set "status"=excluded."status", "percent"=excluded."percent", "time"=excluded."time", "title_snapshot"=excluded."title_snapshot", "done_on"=excluded."done_on", "done_item_ids"=excluded."done_item_ids", "detached_task_id"=excluded."detached_task_id", "memo"=excluded."memo", "ext"=excluded."ext", "at_ms"=excluded."at_ms", "device_id"=excluded."device_id", "seq"=excluded."seq", "created_at"=excluded."created_at", "updated_at"=excluded."updated_at", "deleted_at"=excluded."deleted_at";
  when 'dayMemo' then
    insert into flowme_private.tu_day_memos_v1 select r.* from jsonb_populate_record(null::flowme_private.tu_day_memos_v1, v||jsonb_build_object('owner_id',actor)) r
      on conflict (owner_id,id) do update set "day"=excluded."day", "folder_id"=excluded."folder_id", "body"=excluded."body", "sort_key"=excluded."sort_key", "origin"=excluded."origin", "ext"=excluded."ext", "groups"=excluded."groups", "delete_batch"=excluded."delete_batch", "seq"=excluded."seq", "created_at"=excluded."created_at", "updated_at"=excluded."updated_at", "deleted_at"=excluded."deleted_at";
  when 'preferences' then update flowme_private.tu_accounts_v1 a set settings=v->'settings',settings_seq=(v->>'seq')::bigint,
    settings_at=(v->>'updated_at')::timestamptz where a.owner_id=actor;
  else raise exception using errcode='TU001',message='shape';
  end case;
end;
$body$;
revoke all on function flowme_private.tu_write_stage3(text,jsonb) from public, anon, authenticated, service_role;

create function flowme_private.tu_repeat_valid_stage3(r jsonb)
returns boolean language plpgsql immutable security invoker set search_path = ''
as $body$
declare rule jsonb:=r->'rule'; f text:=rule->>'freq'; ending jsonb:=r->'ends'; items jsonb:=coalesce(r->'checklist','[]'); a jsonb; v jsonb;
begin
  if not flowme_private.tu_keys_internal_v1(r,array['title','rule','ends','start_date'],array['memo','folder_id','time','checklist','notify_off'])
    or not flowme_private.tu_text_internal_v1(r->'title',1,2000) or r->>'title' ~ '[\r\n]'
    or not flowme_private.tu_date_internal_v1(r->'start_date') or r->>'start_date' is null
    or (r ? 'memo' and r->>'memo' is not null and not flowme_private.tu_text_internal_v1(r->'memo',0,20000))
    or (r ? 'time' and r->>'time' is not null and r->>'time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,6})?)?$')
    or (r ? 'notify_off' and jsonb_typeof(r->'notify_off') is distinct from 'boolean')
    or jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items)>500 then return false; end if;
  for a in select value from jsonb_array_elements(items) loop
    if not flowme_private.tu_keys_internal_v1(a,array['id','title']) or not flowme_private.tu_text_internal_v1(a->'id',1,160)
       or not flowme_private.tu_text_internal_v1(a->'title',1,2000) or a->>'title' ~ '[\r\n]' then return false; end if;
  end loop;
  if (select count(distinct e->>'id') from jsonb_array_elements(items)e)<>jsonb_array_length(items) then return false; end if;
  if ending->>'kind'='none' then
    if not flowme_private.tu_keys_internal_v1(ending,array['kind']) then return false; end if;
  elsif ending->>'kind'='until' then
    if not flowme_private.tu_keys_internal_v1(ending,array['kind','date']) or not flowme_private.tu_date_internal_v1(ending->'date')
      or ending->>'date' is null or ending->>'date'<r->>'start_date' then return false; end if;
  elsif ending->>'kind'='count' then
    if not flowme_private.tu_keys_internal_v1(ending,array['kind','count']) or not flowme_private.tu_uint_internal_v1(ending->'count')
      or (ending->>'count')::numeric not between 1 and 1000000 then return false; end if;
  else return false; end if;
  if f in ('daily','weekdays') then return flowme_private.tu_keys_internal_v1(rule,array['freq']); end if;
  if f in ('weekly','monthly') and rule->'period_only'='true'::jsonb then return flowme_private.tu_keys_internal_v1(rule,array['freq','period_only']); end if;
  if f='weekly' then
    a:=rule->'weekdays';
    return flowme_private.tu_keys_internal_v1(rule,array['freq','weekdays']) and jsonb_typeof(a)='array' and jsonb_array_length(a) between 1 and 7
      and not exists(select 1 from jsonb_array_elements(a)e where jsonb_typeof(e)<>'number' or e::text !~ '^[1-7]$')
      and (select count(distinct e) from jsonb_array_elements(a)e)=jsonb_array_length(a);
  end if;
  if f='monthly' and rule ? 'nth' then
    v:=rule->'nth';
    return flowme_private.tu_keys_internal_v1(rule,array['freq','nth']) and flowme_private.tu_keys_internal_v1(v,array['week','weekday'])
      and (v->'week')::text ~ '^(-1|[1-5])$' and (v->'weekday')::text ~ '^[1-7]$';
  end if;
  return f in ('monthly','yearly') and flowme_private.tu_uint_internal_v1(rule->'month_day') and (rule->>'month_day')::int between 1 and 31
    and (f='monthly' and flowme_private.tu_keys_internal_v1(rule,array['freq','month_day'])
      or f='yearly' and flowme_private.tu_keys_internal_v1(rule,array['freq','month','month_day'])
        and flowme_private.tu_uint_internal_v1(rule->'month') and (rule->>'month')::int between 1 and 12);
exception when data_exception then return false;
end;
$body$;
revoke all on function flowme_private.tu_repeat_valid_stage3(jsonb) from public, anon, authenticated, service_role;

create function flowme_private.tu_matches_stage3(r jsonb, target date)
returns boolean language plpgsql immutable security invoker set search_path = ''
as $body$
declare
  first_day date:=(r->>'start_date')::date; rule jsonb:=r->'rule'; f text:=rule->>'freq';
  count_limit integer:=(r#>>'{ends,count}')::int; hits integer:=0; chosen int[]; delta int; i int;
  m date; m_last date; candidate date; ordinal int:=(rule#>>'{nth,week}')::int; wd int:=(rule#>>'{nth,weekday}')::int;
begin
  if r is null or target<first_day or r->>'deleted_at' is not null or target>=(r->>'stopped_on')::date
    or target>(r#>>'{ends,date}')::date then return false; end if;
  if f in ('daily','weekdays','weekly') then
    chosen:=case when f='daily' then array[1,2,3,4,5,6,7] when f='weekdays' then array[1,2,3,4,5]
      when rule->'period_only'='true'::jsonb then array[1] else array(select x::int from jsonb_array_elements_text(rule->'weekdays') x) end;
    if not extract(isodow from target)::int=any(chosen) then return false; end if;
    if count_limit is null then return true; end if;
    delta:=target-first_day+1;hits:=(delta/7)*cardinality(chosen);
    for i in 0..(delta%7)-1 loop
      if extract(isodow from first_day+i)::int=any(chosen) then hits:=hits+1;end if;
    end loop;
    return hits<=count_limit;
  end if;
  -- Count-limited fifth weekdays can skip a month. Only visit month boundaries.
  m:=date_trunc('month',case when count_limit is null then target else first_day end)::date;
  while m<=target loop
    if f<>'yearly' or extract(month from m)::int=(rule->>'month')::int then
      m_last:=(m+interval '1 month'-interval '1 day')::date;
      if rule->'period_only'='true'::jsonb then candidate:=m;
      elsif ordinal=-1 then candidate:=m_last-(extract(isodow from m_last)::int-wd+7)%7;
      elsif ordinal is not null then candidate:=m+(wd-extract(isodow from m)::int+7)%7+7*(ordinal-1);
      else candidate:=m+least((rule->>'month_day')::int,extract(day from m_last)::int)-1;end if;
      if candidate<=m_last and candidate>=first_day then
        hits:=hits+1;
        if hits>count_limit then return false; end if;
        if candidate=target then return true; end if;
      end if;
    end if;
    m:=(m+interval '1 month')::date;
  end loop;
  return false;
end;
$body$;
revoke all on function flowme_private.tu_matches_stage3(jsonb,date) from public, anon, authenticated, service_role;

create function flowme_private.tu_family_stage3(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $body$
declare actor uuid:=auth.uid(); rid text:=op->>'id'; n bigint:=(mark->>'s')::bigint; mode text:=op->>'kind';
  prior flowme_private.tu_tasks_v1%rowtype; members text[]; member text; batch text;
begin
  if not flowme_private.tu_keys_internal_v1(op,case when mode='task.delete' then array['opId','kind','id','at','base','deleteBatch'] else array['opId','kind','id','at'] end)
    or not flowme_private.tu_millis_internal_v1(op->'at') or not flowme_private.tu_text_internal_v1(op->'id',1,160)
    or mode='task.delete' and (not flowme_private.tu_uint_internal_v1(op->'base') or not flowme_private.tu_text_internal_v1(op->'deleteBatch',1,160)) then
    raise exception using errcode='TU001',message='shape'; end if;
  select t.* into prior from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=rid;
  if not found then raise exception using errcode='TU001',message='missing'; end if;
  if mode='task.delete' and prior.deleted_at is not null or mode='task.restore' and prior.deleted_at is null then return '{"result":"noop"}'; end if;
  batch:=prior.delete_batch;
  with recursive tree(id) as (
    select rid union select t.id from flowme_private.tu_tasks_v1 t join tree p on t.parent_id=p.id where t.owner_id=actor
  ), ancestors(id,parent_id) as (
    select t.id,t.parent_id from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=rid
    union select t.id,t.parent_id from flowme_private.tu_tasks_v1 t join ancestors c on c.parent_id=t.id where t.owner_id=actor
  )
  select array_agg(t.id order by t.id collate "C") into members from flowme_private.tu_tasks_v1 t where t.owner_id=actor and
    (mode='task.delete' and t.deleted_at is null and t.id in(select id from tree)
     or mode='task.restore' and t.deleted_at is not null and (t.id in(select id from ancestors) or t.delete_batch=batch and t.id in(select id from tree)));
  if mode='task.delete' and exists(select 1 from flowme_private.tu_tasks_v1 t cross join lateral jsonb_each(t.groups) g
    where t.owner_id=actor and t.id=any(members) and (g.value->>'s')::bigint>(op->>'base')::bigint and g.value->>'d'<>mark->>'d') then
    return '{"result":"kept-other"}'; end if;
  foreach member in array members loop
    update flowme_private.tu_tasks_v1 t set seq=n,updated_at=now(),deleted_at=case when mode='task.delete' then now() end,
      delete_batch=case when mode='task.delete' then op->>'deleteBatch' end,
      folder_id=case when mode='task.restore' and not exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=t.folder_id and f.deleted_at is null) then null else t.folder_id end
      where t.owner_id=actor and t.id=member;
    n:=n+1;
  end loop;
  return jsonb_build_object('result','applied','high',n-1);
end;
$body$;
revoke all on function flowme_private.tu_family_stage3(jsonb,jsonb) from public, anon, authenticated, service_role;

create function flowme_private.tu_purge_stage3(n bigint)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $body$
declare actor uuid:=auth.uid(); cutoff timestamptz:=now()-interval '30 days'; changed boolean:=false;
begin
  -- Called only from a signed write. Cascading task relationships remove the family's records.
  with recursive doomed(id) as (
    select t.id from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.deleted_at<cutoff
    union select t.id from flowme_private.tu_tasks_v1 t join doomed p on p.id=t.parent_id where t.owner_id=actor
  ) delete from flowme_private.tu_conflicts_v1 c where c.owner_id=actor and c.entity='task' and c.entity_id in(select id from doomed);
  delete from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.deleted_at<cutoff;changed:=found;
  delete from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.deleted_at<cutoff;changed:=changed or found;
  delete from flowme_private.tu_day_records_v1 r where r.owner_id=actor and r.deleted_at<cutoff;changed:=changed or found;
  delete from flowme_private.tu_day_memos_v1 m where m.owner_id=actor and m.deleted_at<cutoff;changed:=changed or found;
  delete from flowme_private.tu_repeats_v1 r where r.owner_id=actor and r.deleted_at<cutoff;changed:=changed or found;
  -- Occurrences have no foreign key to the repeat; completed history outlives its template.
  delete from flowme_private.tu_occurrences_v1 o where o.owner_id=actor and o.deleted_at<cutoff;changed:=changed or found;
  if changed then update flowme_private.tu_accounts_v1 a set purge_floor=greatest(a.purge_floor,n) where a.owner_id=actor;
    return '{"result":"applied"}'; end if;
  return '{"result":"noop"}';
end;
$body$;
revoke all on function flowme_private.tu_purge_stage3(bigint) from public, anon, authenticated, service_role;

create function flowme_private.tu_dispatch_stage3(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $body$
declare
  actor uuid:=auth.uid(); cmd text:=op->>'kind'; rid text:=op->>'id'; n bigint:=(mark->>'s')::bigint; device text:=mark->>'d';
  required text[]:=array['opId','kind','id','at']; k text; key_id text:=rid; target date; now_day date;
  draft jsonb:=op->'row'; patch jsonb:=op->'value'; old jsonb; fresh jsonb; template jsonb; item jsonb; field text; note text;
  stamp jsonb:=jsonb_build_object('seq',n,'updated_at',now()); entity jsonb; repeat_defaults jsonb;
  entries jsonb:='[]'; entry jsonb; effect jsonb:='[]'; rec flowme_private.tu_ops_v1%rowtype; curr jsonb; back jsonb;
  checklist jsonb; saved jsonb; previous jsonb; path_key text[]; ids jsonb; folder text; linked jsonb; touched_task boolean:=false;
begin
  case cmd
    when 'repeat.put','memo.put' then required:=required||array['row'];
    when 'repeat.split' then required:=required||array['row','base','day','newId'];
    when 'repeat.stop' then required:=required||array['base','day'];
    when 'repeat.delete','memo.delete' then required:=required||array['base','deleteBatch'];
    when 'occ.put' then required:=required||array['base','day','value'];
    when 'memo.set','settings.set' then required:=required||array['base','value'];
    when 'stage3.undo' then required:=required||array['undoOf'];
    when 'repeat.restore','memo.restore','trash.purge' then null;
    else raise exception using errcode='TU001',message='shape';
  end case;
  if not flowme_private.tu_keys_internal_v1(op,required) or not flowme_private.tu_millis_internal_v1(op->'at')
    or not flowme_private.tu_text_internal_v1(op->'id',1,160)
    or (op ? 'base' and not flowme_private.tu_uint_internal_v1(op->'base'))
    or (op ? 'day' and (op->>'day' is null or not flowme_private.tu_date_internal_v1(op->'day')))
    or (op ? 'deleteBatch' and not flowme_private.tu_text_internal_v1(op->'deleteBatch',1,160))
    or (op ? 'undoOf' and not flowme_private.tu_text_internal_v1(op->'undoOf',1,160))
    or (op ? 'value' and (jsonb_typeof(patch)<>'object' or patch='{}'::jsonb)) then
    raise exception using errcode='TU001',message='shape'; end if;
  if cmd in ('settings.set','trash.purge') and rid<>'account' then raise exception using errcode='TU001',message='id'; end if;
  if cmd='trash.purge' then return flowme_private.tu_purge_stage3(n); end if;
  if cmd='stage3.undo' then
    select p.* into rec from flowme_private.tu_ops_v1 p where p.owner_id=actor and p.op_id=op->>'undoOf' and p.entity_id=rid and p.device_id=device
      and p.result='applied' and p.effect ? 'stage3' and not(p.effect ? 'undone_by')
      and p.epoch=(select a.epoch from flowme_private.tu_accounts_v1 a where a.owner_id=actor);
    if not found then raise exception using errcode='TU001',message='undo-missing'; end if;
    for entry in select e from jsonb_array_elements(rec.effect->'stage3') e loop
      curr:=flowme_private.tu_read_stage3(entry->>'kind',entry->>'key');previous:=entry->'before';saved:=entry->'after';back:=curr;
      if curr is null then raise exception using errcode='TU001',message='undo-missing';end if;
      if entry->>'kind'='preferences' then
        for path_key in
          select array['settings',k] from jsonb_object_keys((saved->'settings')||coalesce(previous->'settings','{}')) k where k<>'notifications'
          union all select array['settings','notifications',k] from jsonb_object_keys(coalesce(saved#>'{settings,notifications}','{}')||coalesce(previous#>'{settings,notifications}','{}')) k
        loop
          if previous#>path_key is distinct from saved#>path_key then
            if curr#>path_key is distinct from saved#>path_key then return '{"result":"kept-other"}';end if;
            if previous#>path_key is null then back:=back#-path_key;
            else back:=jsonb_set(back,path_key,previous#>path_key,true);end if;
          end if;
        end loop;
        if back#>'{settings,notifications}'='{}'::jsonb and previous#>'{settings,notifications}' is null then back:=back#-'{settings,notifications}';end if;
        entries:=entries||jsonb_build_array(jsonb_build_object('kind','preferences','key','account','row',back));
        continue;
      end if;
      for field in select jsonb_object_keys(saved-array['seq','created_at','updated_at','groups','device_id','at_ms']) loop
        if previous='null'::jsonb or previous->field is distinct from saved->field then
          if curr->field is distinct from saved->field then return '{"result":"kept-other"}';end if;
          if previous<>'null'::jsonb then back:=jsonb_set(back,array[field],coalesce(previous->field,'null'));end if;
        end if;
      end loop;
      if previous='null'::jsonb then back:=back||jsonb_build_object('deleted_at',now()); end if;
      if back ? 'groups' then back:=back||jsonb_build_object('groups',jsonb_build_object('change',mark));end if;
      entries:=entries||jsonb_build_array(jsonb_build_object('kind',entry->>'kind','key',entry->>'key','row',back));
    end loop;
  else
    k:=case when cmd like 'repeat.%' then 'repeat' when cmd like 'memo.%' then 'dayMemo' when cmd='occ.put' then 'occurrence' else 'preferences' end;
    target:=(op->>'day')::date;
    if k='occurrence' then key_id:=rid||'|'||(op->>'day');end if;
    old:=flowme_private.tu_read_stage3(k,key_id);
    if cmd in ('repeat.put','memo.put') and old is not null then raise exception using errcode='TU001',message='exists';end if;
    if cmd not in ('repeat.put','memo.put','occ.put','settings.set') and old is null then raise exception using errcode='TU001',message='missing';end if;
    if (cmd in ('repeat.restore','memo.restore') and old->>'deleted_at' is null)
       or (cmd in ('repeat.delete','memo.delete') and old->>'deleted_at' is not null) then return '{"result":"noop"}';end if;
    if cmd='memo.set' and old->>'deleted_at' is null and old @> patch then return '{"result":"noop"}';end if;
    if k in ('repeat','dayMemo') and op ? 'base' and (old->>'seq')::bigint>(op->>'base')::bigint and old#>>'{groups,change,d}'<>device then
      raise exception using errcode='TU001',message='exists';end if;
    entity:=jsonb_build_object('created_at',now(),'updated_at',now(),'seq',n,'deleted_at',null,'delete_batch',null,'origin',null,'ext','{}'::jsonb,
      'groups',jsonb_build_object('change',mark));
    repeat_defaults:=entity||jsonb_build_object('memo',null,'folder_id',null,'time',null,'checklist','[]'::jsonb,'notify_off',false,'stopped_on',null,'prev_repeat_id',null);
    if cmd in ('repeat.put','repeat.split','memo.put') and
      (case when cmd='repeat.split' then op->>'newId' else rid end) !~ (case when k='repeat' then '^repeat-' else '^memo-' end || '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
      raise exception using errcode='TU001',message='id';end if;
    if cmd in ('repeat.put','repeat.split') and flowme_private.tu_repeat_valid_stage3(draft) is not true then raise exception using errcode='TU001',message='shape';end if;
    folder:=coalesce(draft->>'folder_id',patch->>'folder_id');
    if folder is not null and not exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=folder and f.deleted_at is null) then
      raise exception using errcode='TU001',message='folder-missing';end if;
    case cmd
      when 'repeat.put' then fresh:=repeat_defaults||draft||jsonb_build_object('id',rid);
      when 'repeat.delete','memo.delete' then fresh:=old||jsonb_build_object('deleted_at',now(),'delete_batch',op->>'deleteBatch');
      when 'repeat.restore','memo.restore' then
        fresh:=old||jsonb_build_object('deleted_at',null,'delete_batch',null);
        if old->>'folder_id' is not null and not exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=old->>'folder_id' and f.deleted_at is null) then
          fresh:=fresh||jsonb_build_object('folder_id',null);end if;
      when 'repeat.stop','repeat.split' then
        if old->>'deleted_at' is not null or target<(old->>'start_date')::date then raise exception using errcode='TU001',message='date';end if;
        if cmd='repeat.stop' then
          if (old->>'stopped_on')::date<=target then return '{"result":"noop"}';end if;
          fresh:=old||jsonb_build_object('stopped_on',target);
        else
          if flowme_private.tu_read_stage3(k,op->>'newId') is not null then raise exception using errcode='TU001',message='exists';end if;
          if flowme_private.tu_matches_stage3(old,target) is not true or (draft->>'start_date')::date<target then raise exception using errcode='TU001',message='date';end if;
          fresh:=old||jsonb_build_object('ends',jsonb_build_object('kind','until','date',target-1),'stopped_on',target);
          entries:=jsonb_build_array(jsonb_build_object('kind',k,'key',op->>'newId','row',repeat_defaults||draft||jsonb_build_object('id',op->>'newId','prev_repeat_id',rid)));
        end if;
      when 'memo.put','memo.set' then
        saved:=case when cmd='memo.put' then draft else patch end;
        if not flowme_private.tu_keys_internal_v1(saved,case when cmd='memo.put' then array['day','body'] else '{}'::text[] end,array['day','body','folder_id','sort_key'])
          or saved ? 'body' and not flowme_private.tu_text_internal_v1(saved->'body',0,20000)
          or saved ? 'day' and saved->>'day' is not null and not flowme_private.tu_date_internal_v1(saved->'day')
          or saved ? 'sort_key' and not flowme_private.tu_text_internal_v1(saved->'sort_key',1,200) then raise exception using errcode='TU001',message='shape';end if;
        fresh:=coalesce(old,entity||jsonb_build_object('id',rid,'folder_id',null,'sort_key','K'))||saved||jsonb_build_object('deleted_at',null,'delete_batch',null);
        if fresh->>'folder_id' is not null and not exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=fresh->>'folder_id' and f.deleted_at is null) then fresh:=fresh||jsonb_build_object('folder_id',null);end if;
      when 'settings.set' then
        if not flowme_private.tu_keys_internal_v1(patch,'{}',array['displayName','notifications'])
          or patch ? 'displayName' and (not flowme_private.tu_text_internal_v1(patch->'displayName',0,100) or patch->>'displayName' ~ '[\r\n]') then
          raise exception using errcode='TU001',message='shape';end if;
        saved:=(old->'settings')||patch;
        if patch ? 'notifications' then
          item:=patch->'notifications';
          if item='{}'::jsonb or not flowme_private.tu_keys_internal_v1(item,'{}',array['morning','timed','evening','quiet','morningTime','eveningTime','quietFrom','quietTo','leadMinutes']) then raise exception using errcode='TU001',message='shape';end if;
          for field in select jsonb_object_keys(item) loop
            if field in ('morning','timed','evening','quiet') and jsonb_typeof(item->field)<>'boolean'
              or field in ('morningTime','eveningTime','quietFrom','quietTo') and coalesce(item->>field,'') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
              or field='leadMinutes' and (not flowme_private.tu_uint_internal_v1(item->field) or (item->>field)::numeric>1440) then raise exception using errcode='TU001',message='shape';end if;
          end loop;
          saved:=jsonb_set(saved,'{notifications}',coalesce(old#>'{settings,notifications}','{}')||item);
        end if;
        if saved=old->'settings' then return '{"result":"noop"}';end if;
        fresh:=old||jsonb_build_object('settings',saved);
      when 'occ.put' then
        template:=flowme_private.tu_read_stage3('repeat',rid);
        if template is null and old is null then raise exception using errcode='TU001',message='missing';end if;
        if (old is null or old->>'deleted_at' is not null) and flowme_private.tu_matches_stage3(template,target) is not true then raise exception using errcode='TU001',message='date';end if;
        if not flowme_private.tu_keys_internal_v1(patch,'{}',array['status','percent','memo','time','title_snapshot','done_on','done_item_ids','detached_task_id','item'])
          or patch ? 'status' and coalesce(patch->>'status','') not in ('open','done','skipped','detached')
          or patch ? 'percent' and (not flowme_private.tu_uint_internal_v1(patch->'percent') or (patch->>'percent')::numeric>100)
          or patch ? 'done_on' and patch->>'done_on' is not null and not flowme_private.tu_date_internal_v1(patch->'done_on')
          or patch ? 'memo' and patch->>'memo' is not null and not flowme_private.tu_text_internal_v1(patch->'memo',0,20000)
          or patch ? 'time' and patch->>'time' is not null and patch->>'time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,6})?)?$'
          or patch ? 'title_snapshot' and (not flowme_private.tu_text_internal_v1(patch->'title_snapshot',1,2000) or patch->>'title_snapshot' ~ '[\r\n]')
          or (patch ? 'item' and patch ? 'done_item_ids') then raise exception using errcode='TU001',message='shape';end if;
        checklist:=coalesce(template->'checklist','[]');
        now_day:=(to_timestamp((mark->>'t')::double precision/1000) at time zone 'Asia/Seoul')::date;
        fresh:=jsonb_build_object('repeat_id',rid,'day',target,'created_at',now(),'status','open','percent',0,'time',template->'time',
          'title_snapshot',template->'title','done_item_ids','[]'::jsonb,'detached_task_id',null,'memo',template->'memo','ext','{}'::jsonb);
        if old->>'deleted_at' is null then fresh:=fresh||coalesce(old,'{}');end if;
        if old->>'deleted_at' is null and old->>'device_id'<>device and (old->>'seq')::bigint>(op->>'base')::bigint
          and (old->>'at_ms')::bigint>(mark->>'t')::bigint and not(patch ? 'item') then return '{"result":"kept-other"}';end if;
        fresh:=fresh||(patch-'item')||jsonb_build_object('at_ms',(mark->>'t')::bigint,'device_id',device,'deleted_at',null);
        if old->>'deleted_at' is null and old->>'status'='detached' and patch->>'detached_task_id' is not null
          and old->>'detached_task_id' is distinct from patch->>'detached_task_id' then raise exception using errcode='TU001',message='exists';end if;
        if patch ? 'done_item_ids' then
          ids:=patch->'done_item_ids';
          if jsonb_typeof(ids)<>'array' or jsonb_array_length(ids)>500 or (select count(distinct x) from jsonb_array_elements(ids)x)<>jsonb_array_length(ids)
            or exists(select 1 from jsonb_array_elements(ids)x where not flowme_private.tu_text_internal_v1(x,1,160)
              or template is not null and not exists(select 1 from jsonb_array_elements(checklist)c where c->'id'=x)) then raise exception using errcode='TU001',message='shape';end if;
        end if;
        if patch ? 'item' then
          item:=patch->'item';
          if not flowme_private.tu_keys_internal_v1(item,array['id','done']) or jsonb_typeof(item->'done')<>'boolean'
            or not exists(select 1 from jsonb_array_elements(checklist)c where c->'id'=item->'id') then raise exception using errcode='TU001',message='shape';end if;
          ids:=fresh->'done_item_ids';
          if item->'done'='true'::jsonb then
            if not ids @> jsonb_build_array(item->'id') then ids:=ids||jsonb_build_array(item->'id');end if;
          else ids:=ids-(item->>'id');end if;
          fresh:=fresh||jsonb_build_object('done_item_ids',ids,'percent',round(100.0*jsonb_array_length(ids)/jsonb_array_length(checklist)),
            'status',case when jsonb_array_length(ids)=jsonb_array_length(checklist) then 'done' else 'open' end);
        end if;
        if fresh->>'status'='done' then fresh:=fresh||jsonb_build_object('percent',100,'done_on',coalesce(patch->>'done_on',old->>'done_on',now_day::text));
        else fresh:=fresh||jsonb_build_object('done_on',null);
          if patch->>'status'='open' and not(patch ? 'percent') and old->>'status'='done' and not(patch ? 'item') then fresh:=fresh||'{"percent":0}'::jsonb;end if;
        end if;
        if (fresh->>'status'='detached')<>(fresh->>'detached_task_id' is not null) then raise exception using errcode='TU001',message='shape';end if;
        if fresh->>'detached_task_id' is not null then
          linked:=jsonb_build_object('repeat_id',rid,'day',target);
          update flowme_private.tu_tasks_v1 t set repeat_from=linked,updated_at=now(),seq=n where t.owner_id=actor and t.id=fresh->>'detached_task_id' and t.deleted_at is null and (t.repeat_from is null or t.repeat_from=linked);
          if not found then raise exception using errcode='TU001',message='missing';end if;touched_task:=true;n:=n+1;
        end if;
    end case;
    if fresh ? 'groups' then fresh:=fresh||jsonb_build_object('groups',jsonb_build_object('change',mark));end if;
    entries:=jsonb_build_array(jsonb_build_object('kind',k,'key',key_id,'row',fresh))||entries;
  end if;
  for entry in select e from jsonb_array_elements(entries)e loop
    old:=flowme_private.tu_read_stage3(entry->>'kind',entry->>'key');
    perform flowme_private.tu_write_stage3(entry->>'kind',(entry->'row')||stamp||jsonb_build_object('seq',n));
    effect:=effect||jsonb_build_array(jsonb_build_object('kind',entry->>'kind','key',entry->>'key','before',old,
      'after',flowme_private.tu_read_stage3(entry->>'kind',entry->>'key')));
    n:=n+1;
  end loop;
  if cmd='stage3.undo' then
    update flowme_private.tu_ops_v1 p set effect=p.effect||jsonb_build_object('undone_by',op->>'opId') where p.owner_id=actor and p.op_id=op->>'undoOf';
    return jsonb_build_object('result','applied','high',n-1);
  end if;
  return jsonb_build_object('result','applied','high',n-1,'effect',jsonb_build_object('stage3',effect));
exception when data_exception or check_violation or not_null_violation then raise exception using errcode='TU001',message='shape';
end;
$body$;
revoke all on function flowme_private.tu_dispatch_stage3(jsonb,jsonb) from public, anon, authenticated, service_role;

create or replace function flowme_private.tu_operation_internal_v1(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $operation$
declare
  actor uuid := auth.uid();
  kind_name text := op->>'kind';
  required text[] := array['opId','kind','id','at'];
  optional text[] := '{}';
  before_conflict jsonb; answer jsonb;
  task flowme_private.tu_tasks_v1%rowtype;
  new_seq bigint := (mark->>'s')::bigint;
begin
  if kind_name in ('repeat.put','repeat.stop','repeat.split','repeat.delete','repeat.restore','occ.put','memo.put','memo.set','memo.delete','memo.restore','settings.set','stage3.undo','trash.purge') then
    return flowme_private.tu_dispatch_stage3(op,mark);
  end if;
  if kind_name in ('task.delete','task.restore') then return flowme_private.tu_family_stage3(op,mark);end if;
  case kind_name
    when 'task.put','folder.put' then required := required || array['row'];
    when 'folder.set' then required:=required||array['base','value'];
    when 'folder.delete' then required:=required||array['base','withTasks','deleteBatch'];
    when 'folder.restore' then optional:=array['deleteBatch'];
    when 'record.put' then required:=required||array['base','day','percent']; optional:=array['undoOf'];
    when 'conflict.reopen' then required:=required||array['undoOf'];
    when 'task.set' then required := required || array['base','group','value'];
    when 'task.move' then required := required || array['base','today','to','sort_key']; optional := array['undoOf'];
    when 'task.delete' then required := required || array['base','deleteBatch'];
    when 'task.restore' then null;
    when 'conflict.resolve' then required := required || array['choose']; optional := array['otherDevice','copyId'];
    else raise exception using errcode = 'TU001', message = 'shape';
  end case;
  if not flowme_private.tu_keys_internal_v1(op, required, optional)
     or not flowme_private.tu_millis_internal_v1(op->'at')
     or (op ? 'base' and not flowme_private.tu_uint_internal_v1(op->'base'))
     or (op ? 'otherDevice' and not flowme_private.tu_text_internal_v1(op->'otherDevice',1,64))
     or (op ? 'undoOf' and not flowme_private.tu_text_internal_v1(op->'undoOf',1,160))
     or (op ? 'deleteBatch' and not flowme_private.tu_text_internal_v1(op->'deleteBatch',1,160)) then
    raise exception using errcode = 'TU001', message = 'shape';
  end if;
  if not flowme_private.tu_text_internal_v1(op->'id',1,160) then raise exception using errcode = 'TU001', message = 'id'; end if;
  if kind_name='folder.delete' and pg_catalog.jsonb_typeof(op->'withTasks') is distinct from 'boolean' then raise exception using errcode='TU001',message='shape'; end if;
  if op ? 'copyId' and (not flowme_private.tu_text_internal_v1(op->'copyId',1,160) or op->>'choose'<>'both') then raise exception using errcode='TU001',message='shape'; end if;
  if kind_name in ('folder.put','folder.set','folder.delete','folder.restore') then return flowme_private.tu_folder_stage2(op,mark); end if;
  if kind_name='record.put' then return flowme_private.tu_progress_stage2(op,mark); end if;
  if kind_name='conflict.reopen' then return flowme_private.tu_reopen_stage2(op,mark); end if;
  if kind_name='conflict.resolve' then
    select pg_catalog.to_jsonb(c)-'owner_id' into before_conflict from flowme_private.tu_conflicts_v1 c where c.owner_id=actor and c.id=op->>'id';
    answer:=case when op->>'choose'='both' then flowme_private.tu_both_stage2(op,mark) else flowme_private.tu_resolve_internal_v1(op,mark) end;
    if answer->>'result'='applied' then
      answer:=answer||pg_catalog.jsonb_build_object('effect',pg_catalog.jsonb_build_object('before',before_conflict,'s',new_seq,
        'copyId',case when answer->'createdTask'='true'::jsonb then op->>'copyId' end));
    end if;
    return answer;
  end if;
  if kind_name='task.put' then return flowme_private.tu_put_internal_v1(op,mark); end if;
  select t.* into task from flowme_private.tu_tasks_v1 t where t.owner_id = actor and t.id = op->>'id';
  if not found then raise exception using errcode = 'TU001', message = 'missing'; end if;
  if kind_name in ('task.set','task.move') then return flowme_private.tu_edit_internal_v1(op,mark,task); end if;
  if kind_name = 'task.restore' then
    if task.deleted_at is null then return '{"result":"noop"}'::jsonb; end if;
    perform flowme_private.tu_revive_internal_v1(task.id, new_seq);
  else
    if task.deleted_at is not null then return '{"result":"noop"}'::jsonb; end if;
    if exists (select 1 from pg_catalog.jsonb_each(task.groups) g
      where (g.value->>'s')::bigint > (op->'base')::bigint and g.value->>'d' <> mark->>'d') then
      return '{"result":"kept-other"}'::jsonb;
    end if;
    update flowme_private.tu_tasks_v1 t set deleted_at = pg_catalog.now(), delete_batch = op->>'deleteBatch',
      updated_at = pg_catalog.now(), seq = new_seq where t.owner_id = actor and t.id = task.id;
  end if;
  return '{"result":"applied"}'::jsonb;
end;
$operation$;

create or replace function flowme_private.tu_apply_v1(batch_text text, proof text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $tu_apply$
declare
  actor uuid := auth.uid();
  batch jsonb;
  command jsonb;
  op jsonb;
  op_count int := 0;
  op_ids text[] := '{}';
  logged_rejection boolean := false;
  signing_key bytea;
  account flowme_private.tu_accounts_v1%rowtype;
  stored flowme_private.tu_ops_v1%rowtype;
  current_seq bigint;
  seq_at_start bigint;
  now_ms bigint;
  task_count bigint;
  folder_count bigint;
  tasks_at_start bigint;
  folders_at_start bigint;
  result_name text;
  reason_name text;
  effect_value jsonb;
  outcome jsonb;
  command_results jsonb;
  phase3_compound boolean;
  all_results jsonb := '[]'::jsonb;
  page jsonb;
begin
  if actor is null or flowme_private.live_session_v1() is not true then
    return '{"ok":false,"reason":"unauthenticated"}'::jsonb;
  end if;
  if batch_text is null or pg_catalog.octet_length(batch_text) > 1000000 or proof is null or proof !~ '^[0-9a-f]{64}$' then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  begin
    batch := batch_text::jsonb;
  exception when data_exception then return '{"ok":false,"reason":"invalid"}'::jsonb;
  end;
  if not flowme_private.tu_keys_internal_v1(batch, array['schema','epoch','deviceId','batchId','cursor','commands'])
     or batch->>'schema' is distinct from 'flowme-tu-batch/1'
     or not flowme_private.tu_uint_internal_v1(batch->'epoch')
     or not flowme_private.tu_uint_internal_v1(batch->'cursor')
     or not flowme_private.tu_text_internal_v1(batch->'deviceId',1,64)
     or not flowme_private.tu_text_internal_v1(batch->'batchId',1,160)
     or pg_catalog.jsonb_typeof(batch->'commands') is distinct from 'array' then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  if pg_catalog.jsonb_array_length(batch->'commands') not between 1 and 200 then return '{"ok":false,"reason":"invalid"}'::jsonb; end if;
  for command in select item from pg_catalog.jsonb_array_elements(batch->'commands') as entries(item) loop
    if not flowme_private.tu_keys_internal_v1(command, array['cmdId','ops'])
       or not flowme_private.tu_text_internal_v1(command->'cmdId',1,160)
       or pg_catalog.jsonb_typeof(command->'ops') is distinct from 'array' then
      return '{"ok":false,"reason":"invalid"}'::jsonb;
    end if;
    if pg_catalog.jsonb_array_length(command->'ops') = 0 then return '{"ok":false,"reason":"invalid"}'::jsonb; end if;
    op_count := op_count + pg_catalog.jsonb_array_length(command->'ops');
    if op_count > 500 then return '{"ok":false,"reason":"invalid"}'::jsonb; end if;
    for op in select item from pg_catalog.jsonb_array_elements(command->'ops') as entries(item) loop
      -- A command rejection must itself be recordable and identifiable on replay.
      if not flowme_private.tu_text_internal_v1(op->'opId',1,160) or pg_catalog.jsonb_typeof(op->'kind') is distinct from 'string' then
        return '{"ok":false,"reason":"invalid"}'::jsonb;
      end if;
      op_ids := pg_catalog.array_append(op_ids, op->>'opId');
    end loop;
  end loop;
  if op_count <> (select pg_catalog.count(distinct id collate pg_catalog."C") from pg_catalog.unnest(op_ids) id) then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  select secret_key into signing_key from flowme_private.alpha_command_signing_keys_v1 where id;
  if signing_key is null then return '{"ok":false,"reason":"unavailable"}'::jsonb; end if;
  if proof <> pg_catalog.encode(extensions.hmac(pg_catalog.convert_to(
      actor::text || E'\n' || 'flowme-tu-batch/1' || E'\n' || batch_text,'UTF8'), signing_key, 'sha256'),'hex') then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  select a.* into account from flowme_private.tu_accounts_v1 a where a.owner_id = actor for update;
  if not found or account.state <> 'moved' then return '{"ok":false,"reason":"not-enabled"}'::jsonb; end if;
  if flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}'::jsonb; end if;
  if (batch->'epoch')::numeric <> account.epoch then return '{"ok":false,"reason":"epoch-mismatch"}'::jsonb; end if;
  current_seq := account.seq;
  now_ms := pg_catalog.floor(extract(epoch from pg_catalog.clock_timestamp()) * 1000)::bigint;
  for command in select item from pg_catalog.jsonb_array_elements(batch->'commands') as entries(item) loop
    seq_at_start := current_seq;
    tasks_at_start := task_count;
    folders_at_start := folder_count;
    command_results := '[]'::jsonb;
    phase3_compound:=jsonb_array_length(command->'ops')>1 and exists(select 1 from jsonb_array_elements(command->'ops') q where q->>'kind' ~ '^(repeat|occ|memo|settings|stage3|trash)\.');
    begin
      for op in select item from pg_catalog.jsonb_array_elements(command->'ops') as entries(item) loop
        select o.* into stored from flowme_private.tu_ops_v1 o where o.owner_id = actor and o.op_id = op->>'opId';
        if found then
          if stored.payload <> op then raise exception using errcode = 'TU001', message = 'idempotency-conflict'; end if;
          result_name := stored.result;
          effect_value := stored.effect;
          if result_name='rejected' then raise exception using errcode='TU001',message=coalesce(effect_value->>'reason','internal'); end if;
        else
          current_seq := current_seq + 1;
          if not flowme_private.tu_millis_internal_v1(op->'at') then raise exception using errcode = 'TU001', message = 'shape'; end if;
          outcome := flowme_private.tu_operation_internal_v1(op, pg_catalog.jsonb_build_object(
            's', current_seq, 't', least((op->'at')::bigint, now_ms), 'd', batch->>'deviceId'));
          -- Cascading folder membership changes occupy separate cursors so pull pages stay bounded.
          current_seq:=greatest(current_seq,(outcome->>'high')::bigint);
          result_name := outcome->>'result';
          effect_value := outcome->'effect';
          -- Count once per entity type in a batch. The account lock serializes quota checks.
          if op->>'kind' = 'task.put' or outcome->'createdTask' = 'true'::jsonb then
            if task_count is null then select pg_catalog.count(*) into task_count from flowme_private.tu_tasks_v1 t where t.owner_id = actor;
            else task_count := task_count + 1; end if;
            if task_count > 50000 then raise exception using errcode = 'TU001', message = 'limit'; end if;
          elsif op->>'kind' = 'folder.put' then
            if folder_count is null then select pg_catalog.count(*) into folder_count from flowme_private.tu_folders_v1 f where f.owner_id = actor;
            else folder_count := folder_count + 1; end if;
            if folder_count > 1000 then raise exception using errcode = 'TU001', message = 'limit'; end if;
          end if;
          insert into flowme_private.tu_ops_v1 (owner_id,op_id,cmd_id,batch_id,epoch,seq,device_id,kind,entity_id,payload,result,effect,client_at)
            values (actor,op->>'opId',command->>'cmdId',batch->>'batchId',account.epoch,current_seq,batch->>'deviceId',
              op->>'kind',op->>'id',op,result_name,effect_value,pg_catalog.to_timestamp((op->'at')::double precision / 1000));
        end if;
        if phase3_compound and result_name in ('kept-other','conflict') then raise exception using errcode='TU001',message='exists'; end if;
        command_results := command_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
          'opId',op->>'opId','result',result_name,'reason',effect_value->>'reason','conflictId',effect_value->>'conflictId')));
      end loop;
    exception when others then
      -- The subtransaction rolled back its writes. PL/pgSQL variables still hold the attempted values.
      if sqlstate <> 'TU001' then raise log 'flowme tu_apply command SQLSTATE %', sqlstate; end if;
      current_seq := seq_at_start;
      task_count := tasks_at_start;
      folder_count := folders_at_start;
      command_results := '[]'::jsonb;
      reason_name := case when sqlstate = 'TU001' then sqlerrm else 'internal' end;
      for op in select item from pg_catalog.jsonb_array_elements(command->'ops') as entries(item) loop
        insert into flowme_private.tu_ops_v1 (owner_id,op_id,cmd_id,batch_id,epoch,seq,device_id,kind,entity_id,payload,result,effect,client_at)
          values (actor,op->>'opId',command->>'cmdId',batch->>'batchId',account.epoch,seq_at_start,batch->>'deviceId',
            op->>'kind',op->>'id',op,'rejected',pg_catalog.jsonb_build_object('reason',reason_name),
            case when flowme_private.tu_millis_internal_v1(op->'at') then pg_catalog.to_timestamp((op->'at')::double precision / 1000) end)
          on conflict (owner_id,op_id) do nothing;
        if found then logged_rejection := true; end if;
        command_results := command_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'opId',op->>'opId','result','rejected','reason',reason_name));
      end loop;
    end;
    all_results := all_results || command_results;
  end loop;
  -- A new rejection writes a receipt without consuming a sequence number. Exact replays write neither.
  update flowme_private.tu_accounts_v1 a set seq = current_seq, updated_at = pg_catalog.now()
    where a.owner_id = actor and (a.seq <> current_seq or logged_rejection);
  page := flowme_private.tu_page_internal_v1((batch->'cursor')::bigint, current_seq, 500, true);
  return pg_catalog.jsonb_build_object('ok',true,'value',pg_catalog.jsonb_build_object(
    'epoch',account.epoch,'seq',current_seq,'results',all_results,'changed',page->'rows',
    'pullNeeded',page->'rows' = 'null'::jsonb,'conflicts',page->'conflicts'));
exception when others then
  raise log 'flowme tu_apply SQLSTATE %', sqlstate;
  return '{"ok":false,"reason":"unavailable"}'::jsonb;
end;
 $tu_apply$;


-- End 20261118135916_flowme_tu_stage3
-- Install 20261118143816_flowme_tu_stage3_fix
-- Stage 3 corrections. Reuses the existing owner-locked write and all existing grants.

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
      'dayRecords', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) - 'owner_id' order by r.seq, r.task_id collate pg_catalog."C", r.day)
        from flowme_private.tu_day_records_v1 r where r.owner_id = actor and r.seq > cursor_seq and r.seq <= next_seq), '[]'::jsonb)
,
      'repeats', coalesce((select jsonb_agg(to_jsonb(x)-'owner_id' order by x.seq) from flowme_private.tu_repeats_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
      'occurrences', coalesce((select jsonb_agg(to_jsonb(x)-'owner_id' order by x.seq) from flowme_private.tu_occurrences_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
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

create or replace function flowme_private.tu_dispatch_stage3(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $body$
declare
  actor uuid:=auth.uid(); cmd text:=op->>'kind'; rid text:=op->>'id'; n bigint:=(mark->>'s')::bigint; device text:=mark->>'d';
  required text[]:=array['opId','kind','id','at']; k text; key_id text:=rid; target date; now_day date;
  draft jsonb:=op->'row'; patch jsonb:=op->'value'; old jsonb; fresh jsonb; template jsonb; item jsonb; field text; note text;
  stamp jsonb:=jsonb_build_object('seq',n,'updated_at',now()); entity jsonb; repeat_defaults jsonb;
  entries jsonb:='[]'; entry jsonb; effect jsonb:='[]'; rec flowme_private.tu_ops_v1%rowtype; curr jsonb; back jsonb;
  checklist jsonb; saved jsonb; previous jsonb; path_key text[]; ids jsonb; folder text; linked jsonb; touched_task boolean:=false; text_marks jsonb; text_field text; prior_mark jsonb; incoming_fields integer;
begin
  case cmd
    when 'repeat.put','memo.put' then required:=required||array['row'];
    when 'repeat.split' then required:=required||array['row','base','day','newId'];
    when 'repeat.stop' then required:=required||array['base','day'];
    when 'repeat.delete','memo.delete' then required:=required||array['base','deleteBatch'];
    when 'occ.put' then required:=required||array['base','day','value'];
    when 'memo.set','settings.set' then required:=required||array['base','value'];
    when 'stage3.undo' then required:=required||array['undoOf'];
    when 'repeat.restore','memo.restore','trash.purge' then null;
    else raise exception using errcode='TU001',message='shape';
  end case;
  if not flowme_private.tu_keys_internal_v1(op,required) or not flowme_private.tu_millis_internal_v1(op->'at')
    or not flowme_private.tu_text_internal_v1(op->'id',1,160)
    or (op ? 'base' and not flowme_private.tu_uint_internal_v1(op->'base'))
    or (op ? 'day' and (op->>'day' is null or not flowme_private.tu_date_internal_v1(op->'day')))
    or (op ? 'deleteBatch' and not flowme_private.tu_text_internal_v1(op->'deleteBatch',1,160))
    or (op ? 'undoOf' and not flowme_private.tu_text_internal_v1(op->'undoOf',1,160))
    or (op ? 'value' and (jsonb_typeof(patch)<>'object' or patch='{}'::jsonb)) then
    raise exception using errcode='TU001',message='shape'; end if;
  if cmd in ('settings.set','trash.purge') and rid<>'account' then raise exception using errcode='TU001',message='id'; end if;
  if cmd='trash.purge' then return flowme_private.tu_purge_stage3(n); end if;
  if cmd='stage3.undo' then
    select p.* into rec from flowme_private.tu_ops_v1 p where p.owner_id=actor and p.op_id=op->>'undoOf' and p.entity_id=rid and p.device_id=device
      and p.result='applied' and p.effect ? 'stage3' and not(p.effect ? 'undone_by')
      and p.epoch=(select a.epoch from flowme_private.tu_accounts_v1 a where a.owner_id=actor);
    if not found then raise exception using errcode='TU001',message='undo-missing'; end if;
    for entry in select e from jsonb_array_elements(rec.effect->'stage3') e loop
      curr:=flowme_private.tu_read_stage3(entry->>'kind',entry->>'key');previous:=entry->'before';saved:=entry->'after';back:=curr;
      if curr is null then raise exception using errcode='TU001',message='undo-missing';end if;
      if entry->>'kind'='preferences' then
        for path_key in
          select array['settings',property_name.name] from jsonb_object_keys((saved->'settings')||coalesce(previous->'settings','{}')) as property_name(name) where property_name.name<>'notifications'
          union all select array['settings','notifications',property_name.name] from jsonb_object_keys(coalesce(saved#>'{settings,notifications}','{}')||coalesce(previous#>'{settings,notifications}','{}')) as property_name(name)
        loop
          if previous#>path_key is distinct from saved#>path_key then
            if curr#>path_key is distinct from saved#>path_key then return '{"result":"kept-other"}';end if;
            if previous#>path_key is null then back:=back#-path_key;
            else back:=jsonb_set(back,path_key,previous#>path_key,true);end if;
          end if;
        end loop;
        if back#>'{settings,notifications}'='{}'::jsonb and previous#>'{settings,notifications}' is null then back:=back#-'{settings,notifications}';end if;
        entries:=entries||jsonb_build_array(jsonb_build_object('kind','preferences','key','account','row',back));
        continue;
      end if;
      for field in select jsonb_object_keys(saved-array['seq','created_at','updated_at','groups','device_id','at_ms']) loop
        if previous='null'::jsonb or previous->field is distinct from saved->field then
          if curr->field is distinct from saved->field then return '{"result":"kept-other"}';end if;
          if previous<>'null'::jsonb then back:=jsonb_set(back,array[field],coalesce(previous->field,'null'));end if;
        end if;
      end loop;
      if previous='null'::jsonb then back:=back||jsonb_build_object('deleted_at',now()); end if;
      if back ? 'groups' then back:=back||jsonb_build_object('groups',jsonb_build_object('change',mark));end if;
      entries:=entries||jsonb_build_array(jsonb_build_object('kind',entry->>'kind','key',entry->>'key','row',back));
    end loop;
  else
    k:=case when cmd like 'repeat.%' then 'repeat' when cmd like 'memo.%' then 'dayMemo' when cmd='occ.put' then 'occurrence' else 'preferences' end;
    target:=(op->>'day')::date;
    if k='occurrence' then key_id:=rid||'|'||(op->>'day');end if;
    old:=flowme_private.tu_read_stage3(k,key_id);
    if cmd in ('repeat.put','memo.put') and old is not null then raise exception using errcode='TU001',message='exists';end if;
    if cmd not in ('repeat.put','memo.put','occ.put','settings.set') and old is null then raise exception using errcode='TU001',message='missing';end if;
    if (cmd in ('repeat.restore','memo.restore') and old->>'deleted_at' is null)
       or (cmd in ('repeat.delete','memo.delete') and old->>'deleted_at' is not null) then return '{"result":"noop"}';end if;
    if cmd='memo.set' and old->>'deleted_at' is null and old @> patch then return '{"result":"noop"}';end if;
    if k in ('repeat','dayMemo') and op ? 'base' and (old->>'seq')::bigint>(op->>'base')::bigint and old#>>'{groups,change,d}'<>device then
      raise exception using errcode='TU001',message='exists';end if;
    entity:=jsonb_build_object('created_at',now(),'updated_at',now(),'seq',n,'deleted_at',null,'delete_batch',null,'origin',null,'ext','{}'::jsonb,
      'groups',jsonb_build_object('change',mark));
    repeat_defaults:=entity||jsonb_build_object('memo',null,'folder_id',null,'time',null,'checklist','[]'::jsonb,'notify_off',false,'stopped_on',null,'prev_repeat_id',null);
    if cmd in ('repeat.put','repeat.split','memo.put') and
      (case when cmd='repeat.split' then op->>'newId' else rid end) !~ (case when k='repeat' then '^repeat-' else '^memo-' end || '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
      raise exception using errcode='TU001',message='id';end if;
    if cmd in ('repeat.put','repeat.split') and flowme_private.tu_repeat_valid_stage3(draft) is not true then raise exception using errcode='TU001',message='shape';end if;
    folder:=coalesce(draft->>'folder_id',patch->>'folder_id');
    if folder is not null and not exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=folder and f.deleted_at is null) then
      raise exception using errcode='TU001',message='folder-missing';end if;
    case cmd
      when 'repeat.put' then fresh:=repeat_defaults||draft||jsonb_build_object('id',rid);
      when 'repeat.delete','memo.delete' then fresh:=old||jsonb_build_object('deleted_at',now(),'delete_batch',op->>'deleteBatch');
      when 'repeat.restore','memo.restore' then
        fresh:=old||jsonb_build_object('deleted_at',null,'delete_batch',null);
        if old->>'folder_id' is not null and not exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=old->>'folder_id' and f.deleted_at is null) then
          fresh:=fresh||jsonb_build_object('folder_id',null);end if;
      when 'repeat.stop','repeat.split' then
        if old->>'deleted_at' is not null or target<(old->>'start_date')::date then raise exception using errcode='TU001',message='date';end if;
        if cmd='repeat.stop' then
          if (old->>'stopped_on')::date<=target then return '{"result":"noop"}';end if;
          fresh:=old||jsonb_build_object('stopped_on',target);
        else
          if flowme_private.tu_read_stage3(k,op->>'newId') is not null then raise exception using errcode='TU001',message='exists';end if;
          if flowme_private.tu_matches_stage3(old,target) is not true or (draft->>'start_date')::date<target then raise exception using errcode='TU001',message='date';end if;
          fresh:=old||jsonb_build_object('ends',jsonb_build_object('kind','until','date',target-1),'stopped_on',target);
          entries:=jsonb_build_array(jsonb_build_object('kind',k,'key',op->>'newId','row',repeat_defaults||draft||jsonb_build_object('id',op->>'newId','prev_repeat_id',rid)));
        end if;
      when 'memo.put','memo.set' then
        saved:=case when cmd='memo.put' then draft else patch end;
        if not flowme_private.tu_keys_internal_v1(saved,case when cmd='memo.put' then array['day','body'] else '{}'::text[] end,array['day','body','folder_id','sort_key'])
          or saved ? 'body' and not flowme_private.tu_text_internal_v1(saved->'body',0,20000)
          or saved ? 'day' and saved->>'day' is not null and not flowme_private.tu_date_internal_v1(saved->'day')
          or saved ? 'sort_key' and not flowme_private.tu_text_internal_v1(saved->'sort_key',1,200) then raise exception using errcode='TU001',message='shape';end if;
        fresh:=coalesce(old,entity||jsonb_build_object('id',rid,'folder_id',null,'sort_key','K'))||saved||jsonb_build_object('deleted_at',null,'delete_batch',null);
        if fresh->>'folder_id' is not null and not exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=fresh->>'folder_id' and f.deleted_at is null) then fresh:=fresh||jsonb_build_object('folder_id',null);end if;
      when 'settings.set' then
        if not flowme_private.tu_keys_internal_v1(patch,'{}',array['displayName','notifications'])
          or patch ? 'displayName' and (not flowme_private.tu_text_internal_v1(patch->'displayName',0,100) or patch->>'displayName' ~ '[\r\n]') then
          raise exception using errcode='TU001',message='shape';end if;
        saved:=(old->'settings')||patch;
        if patch ? 'notifications' then
          item:=patch->'notifications';
          if item='{}'::jsonb or not flowme_private.tu_keys_internal_v1(item,'{}',array['morning','timed','evening','quiet','morningTime','eveningTime','quietFrom','quietTo','leadMinutes']) then raise exception using errcode='TU001',message='shape';end if;
          for field in select jsonb_object_keys(item) loop
            if field in ('morning','timed','evening','quiet') and jsonb_typeof(item->field)<>'boolean'
              or field in ('morningTime','eveningTime','quietFrom','quietTo') and coalesce(item->>field,'') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
              or field='leadMinutes' and (not flowme_private.tu_uint_internal_v1(item->field) or (item->>field)::numeric>1440) then raise exception using errcode='TU001',message='shape';end if;
          end loop;
          saved:=jsonb_set(saved,'{notifications}',coalesce(old#>'{settings,notifications}','{}')||item);
        end if;
        if saved=old->'settings' then return '{"result":"noop"}';end if;
        fresh:=old||jsonb_build_object('settings',saved);
      when 'occ.put' then
        template:=flowme_private.tu_read_stage3('repeat',rid);
        if template is null and old is null then raise exception using errcode='TU001',message='missing';end if;
        if (old is null or old->>'deleted_at' is not null) and flowme_private.tu_matches_stage3(template,target) is not true then raise exception using errcode='TU001',message='date';end if;
        if not flowme_private.tu_keys_internal_v1(patch,'{}',array['status','percent','memo','time','title_snapshot','done_on','done_item_ids','detached_task_id','item'])
          or patch ? 'status' and coalesce(patch->>'status','') not in ('open','done','skipped','detached')
          or patch ? 'percent' and (not flowme_private.tu_uint_internal_v1(patch->'percent') or (patch->>'percent')::numeric>100)
          or patch ? 'done_on' and patch->>'done_on' is not null and not flowme_private.tu_date_internal_v1(patch->'done_on')
          or patch ? 'memo' and patch->>'memo' is not null and not flowme_private.tu_text_internal_v1(patch->'memo',0,20000)
          or patch ? 'time' and patch->>'time' is not null and patch->>'time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,6})?)?$'
          or patch ? 'title_snapshot' and (not flowme_private.tu_text_internal_v1(patch->'title_snapshot',1,2000) or patch->>'title_snapshot' ~ '[\r\n]')
          or (patch ? 'item' and patch ? 'done_item_ids') then raise exception using errcode='TU001',message='shape';end if;
        checklist:=coalesce(template->'checklist','[]');
        -- Current clients send their device-local completion day. Seoul is the fallback for older commands.
        now_day:=(to_timestamp((mark->>'t')::double precision/1000) at time zone 'Asia/Seoul')::date;
        fresh:=jsonb_build_object('repeat_id',rid,'day',target,'created_at',now(),'status','open','percent',0,'time',template->'time',
          'title_snapshot',template->'title','done_item_ids','[]'::jsonb,'detached_task_id',null,'memo',template->'memo','ext','{}'::jsonb);
        if old->>'deleted_at' is null then fresh:=fresh||coalesce(old,'{}');end if;
        if old is not null and old->>'deleted_at' is null then
          if jsonb_typeof(old#>'{ext,textMarks}')='object' then text_marks:=old#>'{ext,textMarks}';
          else
            prior_mark:=jsonb_build_object('s',old->'seq','d',old->'device_id');
            text_marks:=jsonb_build_object('title_snapshot',prior_mark,'memo',prior_mark);
          end if;
        else text_marks:='{}'::jsonb;end if;
        incoming_fields:=0;
        foreach text_field in array array['title_snapshot','memo'] loop
          if patch ? text_field then
            incoming_fields:=incoming_fields+1;
            if fresh->text_field is distinct from patch->text_field then
              prior_mark:=text_marks->text_field;
              if (prior_mark->>'s')::bigint>(op->>'base')::bigint and prior_mark->>'d'<>device then
                raise exception using errcode='TU001',message='exists';end if;
              text_marks:=jsonb_set(text_marks,array[text_field],jsonb_build_object('s',mark->'s','d',device),true);
            end if;
          end if;
        end loop;
        if old->>'deleted_at' is null and old->>'device_id'<>device and (old->>'seq')::bigint>(op->>'base')::bigint
          and (old->>'at_ms')::bigint>(mark->>'t')::bigint and not(patch ? 'item') then
          if incoming_fields=0 then return '{"result":"kept-other"}';end if;
          if exists(select 1 from jsonb_object_keys(patch) as property_name(name)
            where property_name.name not in ('memo','title_snapshot')) then raise exception using errcode='TU001',message='exists'; end if;
        end if;
        fresh:=fresh||jsonb_build_object('ext',coalesce(fresh->'ext','{}'::jsonb)||jsonb_build_object('textMarks',text_marks));
        fresh:=fresh||(patch-'item')||jsonb_build_object('at_ms',(mark->>'t')::bigint,'device_id',device,'deleted_at',null);
        if old->>'deleted_at' is null and old->>'status'='detached' and patch->>'detached_task_id' is not null
          and old->>'detached_task_id' is distinct from patch->>'detached_task_id' then raise exception using errcode='TU001',message='exists';end if;
        if patch ? 'done_item_ids' then
          ids:=patch->'done_item_ids';
          if jsonb_typeof(ids)<>'array' or jsonb_array_length(ids)>500 or (select count(distinct x) from jsonb_array_elements(ids)x)<>jsonb_array_length(ids)
            or exists(select 1 from jsonb_array_elements(ids)x where not flowme_private.tu_text_internal_v1(x,1,160)
              or template is not null and not exists(select 1 from jsonb_array_elements(checklist)c where c->'id'=x)) then raise exception using errcode='TU001',message='shape';end if;
        end if;
        if patch ? 'item' then
          item:=patch->'item';
          if not flowme_private.tu_keys_internal_v1(item,array['id','done']) or jsonb_typeof(item->'done')<>'boolean'
            or not exists(select 1 from jsonb_array_elements(checklist)c where c->'id'=item->'id') then raise exception using errcode='TU001',message='shape';end if;
          ids:=fresh->'done_item_ids';
          if item->'done'='true'::jsonb then
            if not ids @> jsonb_build_array(item->'id') then ids:=ids||jsonb_build_array(item->'id');end if;
          else ids:=ids-(item->>'id');end if;
          fresh:=fresh||jsonb_build_object('done_item_ids',ids,'percent',round(100.0*jsonb_array_length(ids)/jsonb_array_length(checklist)),
            'status',case when jsonb_array_length(ids)=jsonb_array_length(checklist) then 'done' else 'open' end);
        end if;
        if fresh->>'status'='done' then fresh:=fresh||jsonb_build_object('percent',100,'done_on',coalesce(patch->>'done_on',old->>'done_on',now_day::text));
        else fresh:=fresh||jsonb_build_object('done_on',null);
          if patch->>'status'='open' and not(patch ? 'percent') and old->>'status'='done' and not(patch ? 'item') then fresh:=fresh||'{"percent":0}'::jsonb;end if;
        end if;
        if (fresh->>'status'='detached')<>(fresh->>'detached_task_id' is not null) then raise exception using errcode='TU001',message='shape';end if;
        if fresh->>'detached_task_id' is not null then
          linked:=jsonb_build_object('repeat_id',rid,'day',target);
          update flowme_private.tu_tasks_v1 t set repeat_from=linked,updated_at=now(),seq=n where t.owner_id=actor and t.id=fresh->>'detached_task_id' and t.deleted_at is null and (t.repeat_from is null or t.repeat_from=linked);
          if not found then raise exception using errcode='TU001',message='missing';end if;touched_task:=true;n:=n+1;
        end if;
    end case;
    if fresh ? 'groups' then fresh:=fresh||jsonb_build_object('groups',jsonb_build_object('change',mark));end if;
    entries:=jsonb_build_array(jsonb_build_object('kind',k,'key',key_id,'row',fresh))||entries;
  end if;
  for entry in select e from jsonb_array_elements(entries)e loop
    old:=flowme_private.tu_read_stage3(entry->>'kind',entry->>'key');
    perform flowme_private.tu_write_stage3(entry->>'kind',(entry->'row')||stamp||jsonb_build_object('seq',n));
    effect:=effect||jsonb_build_array(jsonb_build_object('kind',entry->>'kind','key',entry->>'key','before',old,
      'after',flowme_private.tu_read_stage3(entry->>'kind',entry->>'key')));
    n:=n+1;
  end loop;
  if cmd='stage3.undo' then
    update flowme_private.tu_ops_v1 p set effect=p.effect||jsonb_build_object('undone_by',op->>'opId') where p.owner_id=actor and p.op_id=op->>'undoOf';
    return jsonb_build_object('result','applied','high',n-1);
  end if;
  return jsonb_build_object('result','applied','high',n-1,'effect',jsonb_build_object('stage3',effect));
exception when data_exception or check_violation or not_null_violation then raise exception using errcode='TU001',message='shape';
end;
$body$;


-- End 20261118143816_flowme_tu_stage3_fix
-- Install 20261118142210_flowme_tu_send_stop_v1
create or replace function flowme_private.tu_apply_v1(batch_text text, proof text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $tu_apply$
declare
  actor uuid := auth.uid();
  batch jsonb;
  command jsonb;
  op jsonb;
  op_count int := 0;
  op_ids text[] := '{}';
  logged_rejection boolean := false;
  signing_key bytea;
  account flowme_private.tu_accounts_v1%rowtype;
  stored flowme_private.tu_ops_v1%rowtype;
  current_seq bigint;
  seq_at_start bigint;
  now_ms bigint;
  task_count bigint;
  folder_count bigint;
  tasks_at_start bigint;
  folders_at_start bigint;
  result_name text;
  reason_name text;
  effect_value jsonb;
  outcome jsonb;
  command_results jsonb;
  phase3_compound boolean;
  all_results jsonb := '[]'::jsonb;
  page jsonb;
begin
  if actor is null or flowme_private.live_session_v1() is not true then
    return '{"ok":false,"reason":"unauthenticated"}'::jsonb;
  end if;
  if batch_text is null or pg_catalog.octet_length(batch_text) > 1000000 then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  if proof is null or proof !~ '^[0-9a-f]{64}$' then
    return '{"ok":false,"reason":"signing-config"}'::jsonb;
  end if;
  begin
    batch := batch_text::jsonb;
  exception when data_exception then return '{"ok":false,"reason":"invalid"}'::jsonb;
  end;
  if not flowme_private.tu_keys_internal_v1(batch, array['schema','epoch','deviceId','batchId','cursor','commands'])
     or batch->>'schema' is distinct from 'flowme-tu-batch/1'
     or not flowme_private.tu_uint_internal_v1(batch->'epoch')
     or not flowme_private.tu_uint_internal_v1(batch->'cursor')
     or not flowme_private.tu_text_internal_v1(batch->'deviceId',1,64)
     or not flowme_private.tu_text_internal_v1(batch->'batchId',1,160)
     or pg_catalog.jsonb_typeof(batch->'commands') is distinct from 'array' then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  if pg_catalog.jsonb_array_length(batch->'commands') not between 1 and 200 then return '{"ok":false,"reason":"invalid"}'::jsonb; end if;
  for command in select item from pg_catalog.jsonb_array_elements(batch->'commands') as entries(item) loop
    if not flowme_private.tu_keys_internal_v1(command, array['cmdId','ops'])
       or not flowme_private.tu_text_internal_v1(command->'cmdId',1,160)
       or pg_catalog.jsonb_typeof(command->'ops') is distinct from 'array' then
      return '{"ok":false,"reason":"invalid"}'::jsonb;
    end if;
    if pg_catalog.jsonb_array_length(command->'ops') = 0 then return '{"ok":false,"reason":"invalid"}'::jsonb; end if;
    op_count := op_count + pg_catalog.jsonb_array_length(command->'ops');
    if op_count > 500 then return '{"ok":false,"reason":"invalid"}'::jsonb; end if;
    for op in select item from pg_catalog.jsonb_array_elements(command->'ops') as entries(item) loop
      -- A command rejection must itself be recordable and identifiable on replay.
      if not flowme_private.tu_text_internal_v1(op->'opId',1,160) or pg_catalog.jsonb_typeof(op->'kind') is distinct from 'string' then
        return '{"ok":false,"reason":"invalid"}'::jsonb;
      end if;
      op_ids := pg_catalog.array_append(op_ids, op->>'opId');
    end loop;
  end loop;
  if op_count <> (select pg_catalog.count(distinct id collate pg_catalog."C") from pg_catalog.unnest(op_ids) id) then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  select secret_key into signing_key from flowme_private.alpha_command_signing_keys_v1 where id;
  if signing_key is null then return '{"ok":false,"reason":"signing-config"}'::jsonb; end if;
  if proof <> pg_catalog.encode(extensions.hmac(pg_catalog.convert_to(
      actor::text || E'\n' || 'flowme-tu-batch/1' || E'\n' || batch_text,'UTF8'), signing_key, 'sha256'),'hex') then
    return '{"ok":false,"reason":"signing-config"}'::jsonb;
  end if;
  select a.* into account from flowme_private.tu_accounts_v1 a where a.owner_id = actor for update;
  if not found or account.state <> 'moved' then return '{"ok":false,"reason":"not-enabled"}'::jsonb; end if;
  if flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}'::jsonb; end if;
  if (batch->'epoch')::numeric <> account.epoch then return '{"ok":false,"reason":"epoch-mismatch"}'::jsonb; end if;
  current_seq := account.seq;
  now_ms := pg_catalog.floor(extract(epoch from pg_catalog.clock_timestamp()) * 1000)::bigint;
  for command in select item from pg_catalog.jsonb_array_elements(batch->'commands') as entries(item) loop
    seq_at_start := current_seq;
    tasks_at_start := task_count;
    folders_at_start := folder_count;
    command_results := '[]'::jsonb;
    phase3_compound:=jsonb_array_length(command->'ops')>1 and exists(select 1 from jsonb_array_elements(command->'ops') q where q->>'kind' ~ '^(repeat|occ|memo|settings|stage3|trash)\.');
    begin
      for op in select item from pg_catalog.jsonb_array_elements(command->'ops') as entries(item) loop
        select o.* into stored from flowme_private.tu_ops_v1 o where o.owner_id = actor and o.op_id = op->>'opId';
        if found then
          if stored.payload <> op then raise exception using errcode = 'TU001', message = 'idempotency-conflict'; end if;
          result_name := stored.result;
          effect_value := stored.effect;
          if result_name='rejected' then raise exception using errcode='TU001',message=coalesce(effect_value->>'reason','internal'); end if;
        else
          current_seq := current_seq + 1;
          if not flowme_private.tu_millis_internal_v1(op->'at') then raise exception using errcode = 'TU001', message = 'shape'; end if;
          outcome := flowme_private.tu_operation_internal_v1(op, pg_catalog.jsonb_build_object(
            's', current_seq, 't', least((op->'at')::bigint, now_ms), 'd', batch->>'deviceId'));
          -- Cascading folder membership changes occupy separate cursors so pull pages stay bounded.
          current_seq:=greatest(current_seq,(outcome->>'high')::bigint);
          result_name := outcome->>'result';
          effect_value := outcome->'effect';
          -- Count once per entity type in a batch. The account lock serializes quota checks.
          if op->>'kind' = 'task.put' or outcome->'createdTask' = 'true'::jsonb then
            if task_count is null then select pg_catalog.count(*) into task_count from flowme_private.tu_tasks_v1 t where t.owner_id = actor;
            else task_count := task_count + 1; end if;
            if task_count > 50000 then raise exception using errcode = 'TU001', message = 'limit'; end if;
          elsif op->>'kind' = 'folder.put' then
            if folder_count is null then select pg_catalog.count(*) into folder_count from flowme_private.tu_folders_v1 f where f.owner_id = actor;
            else folder_count := folder_count + 1; end if;
            if folder_count > 1000 then raise exception using errcode = 'TU001', message = 'limit'; end if;
          end if;
          insert into flowme_private.tu_ops_v1 (owner_id,op_id,cmd_id,batch_id,epoch,seq,device_id,kind,entity_id,payload,result,effect,client_at)
            values (actor,op->>'opId',command->>'cmdId',batch->>'batchId',account.epoch,current_seq,batch->>'deviceId',
              op->>'kind',op->>'id',op,result_name,effect_value,pg_catalog.to_timestamp((op->'at')::double precision / 1000));
        end if;
        if phase3_compound and result_name in ('kept-other','conflict') then raise exception using errcode='TU001',message='exists'; end if;
        command_results := command_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
          'opId',op->>'opId','result',result_name,'reason',effect_value->>'reason','conflictId',effect_value->>'conflictId')));
      end loop;
    exception when others then
      -- The subtransaction rolled back its writes. PL/pgSQL variables still hold the attempted values.
      if sqlstate <> 'TU001' then raise log 'flowme tu_apply command SQLSTATE %', sqlstate; end if;
      current_seq := seq_at_start;
      task_count := tasks_at_start;
      folder_count := folders_at_start;
      command_results := '[]'::jsonb;
      reason_name := case when sqlstate = 'TU001' then sqlerrm else 'internal' end;
      for op in select item from pg_catalog.jsonb_array_elements(command->'ops') as entries(item) loop
        insert into flowme_private.tu_ops_v1 (owner_id,op_id,cmd_id,batch_id,epoch,seq,device_id,kind,entity_id,payload,result,effect,client_at)
          values (actor,op->>'opId',command->>'cmdId',batch->>'batchId',account.epoch,seq_at_start,batch->>'deviceId',
            op->>'kind',op->>'id',op,'rejected',pg_catalog.jsonb_build_object('reason',reason_name),
            case when flowme_private.tu_millis_internal_v1(op->'at') then pg_catalog.to_timestamp((op->'at')::double precision / 1000) end)
          on conflict (owner_id,op_id) do nothing;
        if found then logged_rejection := true; end if;
        command_results := command_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'opId',op->>'opId','result','rejected','reason',reason_name));
      end loop;
    end;
    all_results := all_results || command_results;
  end loop;
  -- A new rejection writes a receipt without consuming a sequence number. Exact replays write neither.
  update flowme_private.tu_accounts_v1 a set seq = current_seq, updated_at = pg_catalog.now()
    where a.owner_id = actor and (a.seq <> current_seq or logged_rejection);
  page := flowme_private.tu_page_internal_v1((batch->'cursor')::bigint, current_seq, 500, true);
  return pg_catalog.jsonb_build_object('ok',true,'value',pg_catalog.jsonb_build_object(
    'epoch',account.epoch,'seq',current_seq,'results',all_results,'changed',page->'rows',
    'pullNeeded',page->'rows' = 'null'::jsonb,'conflicts',page->'conflicts'));
exception when others then
  raise log 'flowme tu_apply SQLSTATE %', sqlstate;
  return '{"ok":false,"reason":"unavailable"}'::jsonb;
end;
 $tu_apply$;

-- End 20261118142210_flowme_tu_send_stop_v1
-- Install 20261118144806_flowme_tu_migration_v1
-- Stage 4: signed, owner-scoped migration of a frozen v11 source. Apply the legacy guard separately before enabling writes.

create table flowme_private.tu_migrations_v1(
  owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade,
  id text not null, status text not null check(status in ('committed','returned','replaced')),rules_version integer not null,
  source_revision bigint not null,source_token text not null,request_hash text not null,preview_digest text not null,
  snapshot jsonb not null,answers jsonb not null,counts jsonb not null,checks jsonb not null,retained_repeat_days jsonb not null,
  seq_at_commit bigint not null,discarded jsonb,committed_at timestamptz not null default now(),returned_at timestamptz,return_fence jsonb,
  primary key(owner_id,id)
);
create table flowme_private.tu_migration_ledger_v1(
  owner_id uuid not null,migration_id text not null,doc_id text not null,line_index integer not null check(line_index>=0),
  line_id text not null,raw text not null,kind text not null,dest text not null,dest_id text,dest_field text,note text,
  primary key(owner_id,migration_id,doc_id,line_index),
  foreign key(owner_id,migration_id) references flowme_private.tu_migrations_v1(owner_id,id) on delete cascade
);
create table flowme_private.tu_review_items_v1(
  owner_id uuid not null,migration_id text not null,id text not null,source text not null check(source in ('migration','device')),
  doc_id text not null,line_id text not null,line_index bigint not null check(line_index>=0),raw text not null,reason text not null,
  state text not null default 'open' check(state in ('open','kept','resolved')),resolution jsonb,seq bigint not null,
  created_at timestamptz not null default now(),resolved_at timestamptz,primary key(owner_id,migration_id,id),
  foreign key(owner_id,migration_id) references flowme_private.tu_migrations_v1(owner_id,id) on delete cascade
);
create index tu_review_items_by_seq_v1 on flowme_private.tu_review_items_v1(owner_id,seq);
create table flowme_private.tu_flow_imports_v1(
  owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade,
  id text not null,folder_id text not null,flow_ref jsonb not null,anchor_date date,items jsonb not null default '[]',
  paused_at timestamptz,push_choice text,seq bigint not null,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
  primary key(owner_id,id)
);
create index tu_flow_imports_by_seq_v1 on flowme_private.tu_flow_imports_v1(owner_id,seq);
alter table flowme_private.tu_migrations_v1 enable row level security;
alter table flowme_private.tu_migrations_v1 force row level security;
revoke all on table flowme_private.tu_migrations_v1 from public, anon, authenticated, service_role;
alter table flowme_private.tu_migration_ledger_v1 enable row level security;
alter table flowme_private.tu_migration_ledger_v1 force row level security;
revoke all on table flowme_private.tu_migration_ledger_v1 from public, anon, authenticated, service_role;
alter table flowme_private.tu_review_items_v1 enable row level security;
alter table flowme_private.tu_review_items_v1 force row level security;
revoke all on table flowme_private.tu_review_items_v1 from public, anon, authenticated, service_role;
alter table flowme_private.tu_flow_imports_v1 enable row level security;
alter table flowme_private.tu_flow_imports_v1 force row level security;
revoke all on table flowme_private.tu_flow_imports_v1 from public, anon, authenticated, service_role;

create function flowme_private.tu_migration_hash_v1(raw_text text)
returns text language plpgsql immutable security invoker set search_path=''
as $fn$
begin return pg_catalog.encode(extensions.digest(pg_catalog.convert_to(raw_text,'UTF8'),'sha256'),'hex');end;
$fn$;
revoke all on function flowme_private.tu_migration_hash_v1(text) from public, anon, authenticated, service_role;

create function flowme_private.tu_migration_info_v1()
returns jsonb language plpgsql stable security invoker set search_path=''
as $fn$
declare actor uuid:=auth.uid(); info_row flowme_private.tu_accounts_v1%rowtype; totals jsonb; legacy_closed boolean:=false;
begin
  -- Stage 4 can run before stage 7 is installed and after its separate rollback.
  if to_regprocedure('public.flowme_tu_legacy_closed_v1()') is not null then
    legacy_closed:=public.flowme_tu_legacy_closed_v1() is not false;
  end if;
  select a.* into info_row from flowme_private.tu_accounts_v1 a where a.owner_id=actor;
  if info_row.migration_id is not null then select m.counts into totals from flowme_private.tu_migrations_v1 m where m.owner_id=actor and m.id=info_row.migration_id;end if;
  return jsonb_build_object('id',info_row.migration_id,'state',coalesce(info_row.state,'legacy'),'epoch',coalesce(info_row.epoch,0),
    'cursor',coalesce(info_row.seq,0),'counts',totals,'movedCount',coalesce((totals->>'tasks')::bigint+(totals->>'folders')::bigint+(totals->>'dayMemos')::bigint,0),
    'openReviews',(select count(*) from flowme_private.tu_review_items_v1 r where r.owner_id=actor and r.migration_id=info_row.migration_id and r.state='open'),
    'returnUntil',info_row.return_until,'legacyClosed',legacy_closed,'canReturn',coalesce(not legacy_closed and info_row.state='moved' and now()<info_row.return_until,false));
end;
$fn$;
revoke all on function flowme_private.tu_migration_info_v1() from public, anon, authenticated, service_role;

create function flowme_private.tu_migration_rows_v1(after_seq bigint)
returns jsonb language plpgsql stable security invoker set search_path=''
as $fn$
declare actor uuid:=auth.uid();
begin
  return jsonb_build_object(
    'folders',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.id) from flowme_private.tu_folders_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'tasks',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.id) from flowme_private.tu_tasks_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'dayRecords',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.task_id,r.day) from flowme_private.tu_day_records_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'repeats',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.id) from flowme_private.tu_repeats_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'occurrences',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.repeat_id,r.day) from flowme_private.tu_occurrences_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'dayMemos',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.id) from flowme_private.tu_day_memos_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'imports',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.id) from flowme_private.tu_flow_imports_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'conflicts',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.id) from flowme_private.tu_conflicts_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'operations',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.op_id) from flowme_private.tu_ops_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'reviews',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.migration_id,r.id) from flowme_private.tu_review_items_v1 r where r.owner_id=actor and r.seq>after_seq
      and r.migration_id=(select a.migration_id from flowme_private.tu_accounts_v1 a where a.owner_id=actor)),'[]'::jsonb),
    'preferences',coalesce((select jsonb_agg(jsonb_build_object('id','account','settings',a.settings,'seq',a.settings_seq,'updated_at',a.settings_at)) from flowme_private.tu_accounts_v1 a where a.owner_id=actor and a.settings_seq>after_seq),'[]'::jsonb));
end;
$fn$;
revoke all on function flowme_private.tu_migration_rows_v1(bigint) from public, anon, authenticated, service_role;

create function flowme_private.tu_migration_changes_v1(migration_key text)
returns jsonb language plpgsql stable security invoker set search_path=''
as $fn$
declare actor uuid:=auth.uid(); base_seq bigint; live_seq bigint; delta jsonb; exported text; lines text;
begin
  select m.seq_at_commit,a.seq into strict base_seq,live_seq from flowme_private.tu_migrations_v1 m join flowme_private.tu_accounts_v1 a on a.owner_id=m.owner_id
    where m.owner_id=actor and m.id=migration_key and a.migration_id=m.id;
  delta:=flowme_private.tu_migration_rows_v1(base_seq);
  select string_agg(concat_ws(' ',case when t.deleted_at is not null then '[지움]' when t.status='done' then '[끝냄]' else '[할 일]' end,t.title,t.do_date,t.memo),E'\n' order by t.seq,t.id)
    into lines from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.seq>base_seq;
  exported:=concat_ws(E'\n','새 화면에서 바꾼 내용',lines,'','전체 기록',
    jsonb_pretty(jsonb_build_object('format','flowme-tu-return/1','migrationId',migration_key,'changes',delta-'operations','operations',delta->'operations')));
  return jsonb_build_object('id',migration_key,'cursor',live_seq,'text',exported,'digest',flowme_private.tu_migration_hash_v1(to_jsonb(exported)::text));
end;
$fn$;
revoke all on function flowme_private.tu_migration_changes_v1(text) from public, anon, authenticated, service_role;

create function flowme_private.tu_migrate_read_v1(action text)
returns jsonb language plpgsql stable security definer set search_path=''
as $fn$
declare actor uuid:=auth.uid(); data jsonb; current_id text; docs jsonb; ledger jsonb; reviews jsonb; folders jsonb; guard_can_read boolean;
begin
  if actor is null or flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}'; end if;
  if action='info' then data:=flowme_private.tu_migration_info_v1();
  elsif action='legacy-write-state' then
    -- Old writers may hide a trigger exception behind "unavailable". Inspect the active
    -- definer's privileges before attempting to read even this caller's forced-RLS row.
    select (r.rolsuper or r.rolbypassrls)
      and pg_catalog.has_schema_privilege(r.oid,'flowme_private','USAGE')
      and pg_catalog.has_column_privilege(r.oid,'flowme_private.tu_accounts_v1','owner_id','SELECT')
      and pg_catalog.has_column_privilege(r.oid,'flowme_private.tu_accounts_v1','state','SELECT')
      and pg_catalog.has_any_column_privilege(r.oid,'flowme_private.tu_accounts_v1','UPDATE')
      into guard_can_read from pg_catalog.pg_trigger g
      join pg_catalog.pg_proc p on p.oid=g.tgfoid join pg_catalog.pg_roles r on r.oid=p.proowner
      where g.tgrelid='public.flowme_alpha_accounts'::regclass and g.tgname='flowme_tu_legacy_guard_v1'
        and g.tgfoid=to_regprocedure('flowme_private.tu_legacy_guard_v1()') and g.tgenabled in ('O','A') and not g.tgisinternal;
    if guard_can_read is false then data:='"guard-unavailable"';
    elsif guard_can_read and exists(select 1 from flowme_private.tu_accounts_v1 a where a.owner_id=actor and a.state='moved') then data:='"moved"';
    else data:='"unblocked"';end if;
  elsif action='source' then
    select a.account into data from public.flowme_alpha_accounts a where a.owner_id=actor;
    if data is null then return '{"ok":false,"reason":"no-source"}';end if;
    if data#>>'{space,text,version}' is distinct from '11' then return '{"ok":false,"reason":"unsupported-source"}';end if;
    data:=jsonb_build_object('account',jsonb_build_object('space',data->'space'),'revision',(data->>'revision')::bigint,'sourceToken',flowme_private.tu_migration_hash_v1(data::text));
  elsif action in ('archive','changes') then
    select a.migration_id into current_id from flowme_private.tu_accounts_v1 a where a.owner_id=actor;
    if current_id is null then return '{"ok":false,"reason":"no-archive"}';end if;
    if action='changes' then data:=flowme_private.tu_migration_changes_v1(current_id);
    else
      select coalesce(jsonb_agg(jsonb_build_object('id',d.doc->'id','title',d.doc->'title','lines',coalesce((
        select jsonb_agg(jsonb_build_object('id',l.line->'id','text',l.line->'text') order by l.pos) from jsonb_array_elements(d.doc->'lines') with ordinality l(line,pos)),'[]')) order by d.pos),'[]')
        into docs from flowme_private.tu_migrations_v1 m cross join lateral jsonb_array_elements(coalesce(m.snapshot#>'{account,space,text,documents}','[]')||coalesce(m.snapshot#>'{account,space,text,flows}','[]')) with ordinality d(doc,pos)
        where m.owner_id=actor and m.id=current_id;
      select coalesce(jsonb_agg((to_jsonb(l)-array['owner_id','migration_id','dest_field','note'])
        ||jsonb_strip_nulls(jsonb_build_object('dest_field',l.dest_field,'note',l.note)) order by l.doc_id,l.line_index),'[]') into ledger
        from flowme_private.tu_migration_ledger_v1 l where l.owner_id=actor and l.migration_id=current_id;
      select coalesce(jsonb_agg(to_jsonb(r)-array['owner_id','migration_id','seq','created_at','resolved_at'] order by r.doc_id,r.line_index,r.id),'[]') into reviews
        from flowme_private.tu_review_items_v1 r where r.owner_id=actor and r.migration_id=current_id;
      select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'title',f.title) order by f.sort_key,f.id),'[]') into folders from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.deleted_at is null;
      data:=jsonb_build_object('id',current_id,'documents',docs,'ledger',ledger,'reviews',reviews,'folders',folders);
    end if;
  else return '{"ok":false,"reason":"invalid"}';end if;
  if flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
  return jsonb_build_object('ok',true,'value',data);
end;
$fn$;
revoke all on function flowme_private.tu_migrate_read_v1(text) from public, anon, authenticated, service_role;

create function flowme_private.tu_migration_proof_v1(domain_name text, raw_text text, claimed text)
returns boolean language plpgsql stable security invoker set search_path=''
as $fn$
declare actor uuid:=auth.uid(); signing_key bytea;
begin
  if actor is null or domain_name not in ('action','commit') or claimed is null or claimed !~ '^[0-9a-f]{64}$' then return false;end if;
  select k.secret_key into signing_key from flowme_private.alpha_command_signing_keys_v1 k where k.id;
  return coalesce(claimed=encode(extensions.hmac(convert_to(actor::text||E'\nflowme-tu-migrate-'||domain_name||E'/1\n'||raw_text,'UTF8'),signing_key,'sha256'),'hex'),false);
end;
$fn$;
revoke all on function flowme_private.tu_migration_proof_v1(text,text,text) from public, anon, authenticated, service_role;

create function flowme_private.tu_migration_device_v1(migration_key text, entries jsonb, start_seq bigint)
returns bigint language plpgsql volatile security invoker set search_path=''
as $fn$
declare actor uuid:=auth.uid(); high bigint:=start_seq; item jsonb; review_key text;
begin
  if jsonb_typeof(entries) is distinct from 'array' or jsonb_array_length(entries)>20000 then raise exception using errcode='TU004',message='invalid';end if;
  for item in select e.value from jsonb_array_elements(entries)e loop
    if not flowme_private.tu_keys_internal_v1(item,array['doc_id','line_index','raw']) or not flowme_private.tu_text_internal_v1(item->'doc_id',1,160)
      or not flowme_private.tu_uint_internal_v1(item->'line_index') or not flowme_private.tu_text_internal_v1(item->'raw',0,300000) then raise exception using errcode='TU004',message='invalid';end if;
    review_key:='device-'||flowme_private.tu_migration_hash_v1('['||to_jsonb(migration_key)::text||','||(item->'doc_id')::text||','||(item->'line_index')::text||','||(item->'raw')::text||']');
    insert into flowme_private.tu_review_items_v1(owner_id,migration_id,id,source,doc_id,line_index,line_id,raw,reason,seq)
      values(actor,migration_key,review_key,'device',item->>'doc_id',(item->>'line_index')::bigint,review_key,item->>'raw','device-leftover',high+1)
      on conflict(owner_id,migration_id,id) do nothing;
    if found then high:=high+1;end if;
  end loop;
  return high;
end;
$fn$;
revoke all on function flowme_private.tu_migration_device_v1(text,jsonb,bigint) from public, anon, authenticated, service_role;

create function flowme_private.tu_migration_fill_v1(rows_value jsonb, imports_value jsonb, start_seq bigint)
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
    cross join lateral jsonb_populate_record(null::flowme_private.tu_repeats_v1,src.item||jsonb_build_object('owner_id',actor,'seq',high+src.pos,'created_at',now(),'updated_at',now())) prepared;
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
revoke all on function flowme_private.tu_migration_fill_v1(jsonb,jsonb,bigint) from public, anon, authenticated, service_role;

create function flowme_private.tu_migration_check_v1(migration_key text, original jsonb, plan_value jsonb)
returns boolean language plpgsql stable security invoker set search_path=''
as $fn$
declare actor uuid:=auth.uid(); actual jsonb; mismatch boolean;
begin
  select jsonb_build_object(
    'lines',(select count(*) from flowme_private.tu_migration_ledger_v1 l where l.owner_id=actor and l.migration_id=migration_key),
    'tasks',(select count(*) from flowme_private.tu_tasks_v1 t where t.owner_id=actor),
    'subtasks',(select count(*) from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.parent_id is not null),
    'done',(select count(*) from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.status='done'),
    'folders',(select count(*) from flowme_private.tu_folders_v1 f where f.owner_id=actor),
    'dayRecords',(select count(*) from flowme_private.tu_day_records_v1 r where r.owner_id=actor),
    'dayMemos',(select count(*) from flowme_private.tu_day_memos_v1 r where r.owner_id=actor),
    'review',(select count(*) from flowme_private.tu_review_items_v1 r where r.owner_id=actor and r.migration_id=migration_key and r.source='migration')) into actual;
  if actual is distinct from plan_value->'counts' then return false;end if;
  -- Check both directions; a missing source row and an extra destination must not cancel in the count.
  with source_lines as (
    select d.doc->>'id' as doc_id,(l.pos-1)::int as line_index,l.line->>'id' as line_id,l.line->>'text' as raw
      from jsonb_array_elements(coalesce(original#>'{space,text,documents}','[]')||coalesce(original#>'{space,text,flows}','[]')) d(doc)
      cross join lateral jsonb_array_elements(d.doc->'lines') with ordinality l(line,pos)
  ), frozen_lines as (
    select l.doc_id,l.line_index,l.line_id,l.raw from flowme_private.tu_migration_ledger_v1 l where l.owner_id=actor and l.migration_id=migration_key
  ) select exists(select 1 from source_lines s full join frozen_lines f using(doc_id,line_index)
    where s.line_id is distinct from f.line_id or s.raw is distinct from f.raw) into mismatch;
  if mismatch then return false;end if;
  if exists(select 1 from flowme_private.tu_migration_ledger_v1 l where l.owner_id=actor and l.migration_id=migration_key and not(case
    when l.dest in ('task','subtask','task-memo','field') then exists(select 1 from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=l.dest_id)
    when l.dest='folder' then l.dest_id is null or exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=l.dest_id)
    when l.dest='repeat' then exists(select 1 from flowme_private.tu_repeats_v1 r where r.owner_id=actor and r.id=l.dest_id)
    when l.dest='review' then exists(select 1 from flowme_private.tu_review_items_v1 r where r.owner_id=actor and r.migration_id=migration_key and r.id=l.dest_id)
    when l.dest='day-memo' then exists(select 1 from flowme_private.tu_day_memos_v1 m where m.owner_id=actor and m.id=l.dest_id)
    when l.dest='day-record' then exists(select 1 from flowme_private.tu_day_records_v1 r where r.owner_id=actor and r.task_id=(l.dest_id::jsonb->>0) and r.day=(l.dest_id::jsonb->>1)::date)
    when l.dest='none' then l.dest_id is null else false end)) then return false;end if;
  if exists(select 1 from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.parent_id is not null
    and not exists(select 1 from flowme_private.tu_tasks_v1 parent where parent.owner_id=actor and parent.id=t.parent_id)) then return false;end if;
  if exists(select 1 from flowme_private.tu_occurrences_v1 o where o.owner_id=actor and o.status<>'done') then return false;end if;
  if (select count(*) from flowme_private.tu_repeats_v1 r where r.owner_id=actor)<>jsonb_array_length(plan_value->'repeats')
    or (select count(*) from flowme_private.tu_flow_imports_v1 i where i.owner_id=actor)<>jsonb_array_length(plan_value->'imports') then return false;end if;
  with wanted as (
    select r.item->>'id' as rid,q.item->>'day' as day,q.item->>'title_snapshot' as title
      from jsonb_array_elements(plan_value->'repeats') r(item) cross join lateral jsonb_array_elements(r.item->'occurrences') q(item)
  ), stored as (
    select o.repeat_id as rid,o.day::text as day,o.title_snapshot as title from flowme_private.tu_occurrences_v1 o where o.owner_id=actor and o.status='done'
  ) select exists(select 1 from wanted w full join stored s using(rid,day) where w.title is distinct from s.title) into mismatch;
  return not mismatch and not exists(select 1 from flowme_private.tu_occurrences_v1 o where o.owner_id=actor and not exists(
     select 1 from flowme_private.tu_repeats_v1 r where r.owner_id=actor and r.id=o.repeat_id))
    and not exists(select 1 from flowme_private.tu_flow_imports_v1 i where i.owner_id=actor and (not exists(
      select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=i.folder_id) or exists(
      select 1 from jsonb_array_elements(i.items) part(item) where not exists(select 1 from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=part.item->>'task_id'))));
end;
$fn$;
revoke all on function flowme_private.tu_migration_check_v1(text,jsonb,jsonb) from public, anon, authenticated, service_role;

-- Return identifiers only. No fields from another author's Flow or the contents of any version survive this projection.
create function flowme_private.tu_migration_public_refs_v1(repository_value jsonb, owner_alias text)
returns jsonb language plpgsql immutable security invoker set search_path=''
as $refs$
declare pairs jsonb;
begin
  if owner_alias is null then return '[]'::jsonb;end if;
  with owned as (
    select f.item->>'id' as fid,f.item->>'currentVersionId' as current_id
    from jsonb_array_elements(repository_value->'flows') f(item) where f.item->>'ownerId'=owner_alias
  ), versions as (
    select v.item->>'id' as vid,v.item->>'flowId' as fid from jsonb_array_elements(repository_value->'versions') v(item)
  ) select case when exists(select 1 from owned o where not exists(select 1 from versions v where v.fid=o.fid and v.vid=o.current_id))
    then null else coalesce((select jsonb_agg(jsonb_build_object('flowId',o.fid,'versionId',v.vid) order by o.fid,v.vid)
      from owned o join versions v on v.fid=o.fid),'[]'::jsonb) end into pairs;
  if pairs is null then raise exception using errcode='TU004',message='migration-check';end if;
  return pairs;
end;
$refs$;
revoke all on function flowme_private.tu_migration_public_refs_v1(jsonb,text) from public, anon, authenticated, service_role;

create function flowme_private.tu_migration_install_v1(input_body jsonb, original jsonb, body_hash text, published_refs jsonb default '[]')
returns jsonb language plpgsql volatile security invoker set search_path=''
as $fn$
declare actor uuid:=auth.uid(); migration_key text:=input_body->>'id'; plan_value jsonb:=input_body->'plan';
  acc flowme_private.tu_accounts_v1%rowtype; prior flowme_private.tu_migrations_v1%rowtype; fresh boolean; high bigint; inserted_ct integer;
begin
  if original#>>'{space,text,version}' is distinct from '11' or (original->>'revision')::bigint is distinct from (input_body->>'expectedRevision')::bigint
    or flowme_private.tu_migration_hash_v1(original::text) is distinct from input_body->>'sourceToken' then raise exception using errcode='TU004',message='source-changed';end if;
  if input_body->>'kind' is distinct from 'commit' or (input_body->>'rulesVersion') is distinct from '1' or migration_key is null or migration_key !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or input_body->>'previewDigest' is null or input_body->>'previewDigest' !~ '^[0-9a-f]{64}$'
    or plan_value->'blockers' is distinct from '[]'::jsonb
    or input_body->'checks' is distinct from '{"lines":true,"tasks":true,"completion":true,"progress":true,"fields":true,"repeatsAndImports":true,"characters":true,"roundTrip":true,"deterministic":true}'::jsonb
    then raise exception using errcode='TU004',message='migration-check';end if;
  insert into flowme_private.tu_accounts_v1(owner_id) values(actor) on conflict(owner_id) do nothing;fresh:=found;
  select a.* into strict acc from flowme_private.tu_accounts_v1 a where a.owner_id=actor for update;
  select m.* into prior from flowme_private.tu_migrations_v1 m where m.owner_id=actor and m.id=migration_key;
  if found then
    if acc.state='moved' and acc.migration_id=migration_key and prior.request_hash=body_hash then return flowme_private.tu_migration_info_v1();end if;
    raise exception using errcode='TU004',message='request-mismatch';
  end if;
  if acc.state='moved' then raise exception using errcode='TU004',message='already-moved';end if;
  if acc.state='returned' then
    update flowme_private.tu_migrations_v1 m set
      discarded=jsonb_build_object('account',to_jsonb(acc)-'owner_id','rows',flowme_private.tu_migration_rows_v1(-1)),status='replaced'
      where m.owner_id=actor and m.id=acc.migration_id and m.status='returned';
    if not found then raise exception using errcode='TU004',message='migration-check';end if;
    delete from flowme_private.tu_ops_v1 t where t.owner_id=actor;
    delete from flowme_private.tu_conflicts_v1 t where t.owner_id=actor;
    delete from flowme_private.tu_flow_imports_v1 t where t.owner_id=actor;
    delete from flowme_private.tu_occurrences_v1 t where t.owner_id=actor;
    delete from flowme_private.tu_day_records_v1 t where t.owner_id=actor;
    delete from flowme_private.tu_day_memos_v1 t where t.owner_id=actor;
    delete from flowme_private.tu_repeats_v1 t where t.owner_id=actor;
    delete from flowme_private.tu_tasks_v1 t where t.owner_id=actor;
    delete from flowme_private.tu_folders_v1 t where t.owner_id=actor;
  end if;
  high:=acc.seq;
  insert into flowme_private.tu_migrations_v1(owner_id,id,status,rules_version,source_revision,source_token,request_hash,preview_digest,
    snapshot,answers,counts,checks,retained_repeat_days,seq_at_commit)
    values(actor,migration_key,'committed',1,(original->>'revision')::bigint,input_body->>'sourceToken',body_hash,input_body->>'previewDigest',
      jsonb_build_object('account',original,'publishedFlows',published_refs),input_body->'answers',plan_value->'counts',input_body->'checks',plan_value->'retainedRepeatDays',high);
  high:=flowme_private.tu_migration_fill_v1(input_body->'rows',plan_value->'imports',high);
  insert into flowme_private.tu_migration_ledger_v1(owner_id,migration_id,doc_id,line_index,line_id,raw,kind,dest,dest_id,dest_field,note)
    select actor,migration_key,e.item->>'doc_id',(e.item->>'line_index')::int,e.item->>'line_id',e.item->>'raw',e.item->>'kind',e.item->>'dest',
      e.item->>'dest_id',e.item->>'dest_field',e.item->>'note' from jsonb_array_elements(plan_value->'ledger') e(item);
  insert into flowme_private.tu_review_items_v1(owner_id,migration_id,id,source,doc_id,line_id,line_index,raw,reason,seq)
    select actor,migration_key,e.item->>'id','migration',e.item->>'doc_id',e.item->>'line_id',(e.item->>'line_index')::int,e.item->>'raw',e.item->>'reason',high+e.pos
      from jsonb_array_elements(plan_value->'reviews') with ordinality e(item,pos);
  get diagnostics inserted_ct=row_count;high:=high+inserted_ct;
  high:=flowme_private.tu_migration_device_v1(migration_key,input_body->'deviceLines',high);
  high:=greatest(high,acc.seq+1);
  if flowme_private.tu_migration_check_v1(migration_key,original,plan_value) is not true then raise exception using errcode='TU004',message='migration-check';end if;
  update flowme_private.tu_migrations_v1 m set seq_at_commit=high where m.owner_id=actor and m.id=migration_key;
  update flowme_private.tu_accounts_v1 a set state='moved',epoch=case when fresh then 1 else acc.epoch+1 end,seq=high,
    purge_floor=greatest(a.purge_floor,acc.seq),migration_id=migration_key,moved_at=now(),return_until=now()+interval '14 days',updated_at=now()
    where a.owner_id=actor;
  return flowme_private.tu_migration_info_v1();
end;
$fn$;
revoke all on function flowme_private.tu_migration_install_v1(jsonb,jsonb,text,jsonb) from public, anon, authenticated, service_role;

create function flowme_private.tu_migrate_commit_v1(commit_text text, proof text)
returns jsonb language plpgsql volatile security definer set search_path=''
as $fn$
declare actor uuid:=auth.uid(); original jsonb; input_body jsonb; value_out jsonb; refs_before jsonb; refs_after jsonb;
begin
  if actor is null or flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
  if flowme_private.tu_migration_proof_v1('commit',commit_text,proof) is not true then return '{"ok":false,"reason":"forbidden"}';end if;
  input_body:=commit_text::jsonb;
  -- Legacy writers take the same row lock before the old-table trigger checks the TU state.
  select a.account into original from public.flowme_alpha_accounts a where a.owner_id=actor for update;
  if original is null then return '{"ok":false,"reason":"no-source"}';end if;
  if not exists(select 1 from pg_catalog.pg_trigger g where g.tgrelid='public.flowme_alpha_accounts'::regclass
    and g.tgname='flowme_tu_legacy_guard_v1' and g.tgenabled in ('O','A') and not g.tgisinternal
    and g.tgfoid=to_regprocedure('flowme_private.tu_legacy_guard_v1()')) then return '{"ok":false,"reason":"unavailable"}';end if;
  perform 1 from flowme_private.tu_accounts_v1 a where a.owner_id=actor for update;
  if flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
  select flowme_private.tu_migration_public_refs_v1(s.repository,i.public_actor_id) into refs_before
    from flowme_private.alpha_social_state_v1 s left join flowme_private.alpha_social_identities_v1 i on i.owner_id=actor where s.id;
  if refs_before is null then raise exception using errcode='TU004',message='migration-check';end if;
  value_out:=flowme_private.tu_migration_install_v1(input_body,original,flowme_private.tu_migration_hash_v1(commit_text),refs_before);
  select flowme_private.tu_migration_public_refs_v1(s.repository,i.public_actor_id) into refs_after
    from flowme_private.alpha_social_state_v1 s left join flowme_private.alpha_social_identities_v1 i on i.owner_id=actor where s.id;
  if refs_after is distinct from refs_before then raise exception using errcode='TU004',message='source-changed';end if;
  if flowme_private.live_session_v1() is not true then raise exception using errcode='TU004',message='unauthenticated';end if;
  return jsonb_build_object('ok',true,'value',value_out);
exception when sqlstate 'TU004' then return jsonb_build_object('ok',false,'reason',sqlerrm);
  when data_exception or integrity_constraint_violation then return '{"ok":false,"reason":"migration-check"}';
end;
$fn$;
revoke all on function flowme_private.tu_migrate_commit_v1(text,text) from public, anon, authenticated, service_role;

create function flowme_private.tu_migration_review_v1(migration_key text, review_key text, decision_value jsonb, start_seq bigint, account_epoch integer)
returns bigint language plpgsql volatile security invoker set search_path=''
as $fn$
declare actor uuid:=auth.uid(); review_row flowme_private.tu_review_items_v1%rowtype; target_row flowme_private.tu_tasks_v1%rowtype;
  mode text:=decision_value->>'kind'; sent_ms bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint; high bigint:=start_seq;
  op jsonb; outcome jsonb; next_memo text; destination text;
begin
  select r.* into review_row from flowme_private.tu_review_items_v1 r where r.owner_id=actor and r.migration_id=migration_key and r.id=review_key for update;
  if not found then raise exception using errcode='TU004',message='review-missing';end if;
  if review_row.source='device' and mode='memo' then raise exception using errcode='TU004',message='invalid';end if;
  if review_row.state<>'open' then
    if review_row.resolution=decision_value then return high;end if;
    if review_row.state<>'kept' then raise exception using errcode='TU004',message='review-changed';end if;
  end if;
  if mode is null or mode not in ('keep','memo','day','folder')
    or not flowme_private.tu_keys_internal_v1(decision_value,case mode when 'day' then array['kind','day'] when 'folder' then array['kind','folderId'] else array['kind'] end)
    or mode='day' and (decision_value->>'day' is null or not flowme_private.tu_date_internal_v1(decision_value->'day')) then raise exception using errcode='TU004',message='invalid';end if;
  if mode='folder' and not exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=decision_value->>'folderId' and f.deleted_at is null)
    then raise exception using errcode='TU004',message='review-changed';end if;
  if mode<>'keep' then
    if mode='memo' then
      select t.* into target_row from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.deleted_at is null
        and t.origin#>>'{legacy,doc_id}'=review_row.doc_id and t.origin#>>'{legacy,line_index}' ~ '^[0-9]{1,9}$'
        order by case when (t.origin#>>'{legacy,line_index}')::int<=review_row.line_index then 0 else 1 end,
          abs((t.origin#>>'{legacy,line_index}')::int-review_row.line_index),t.id limit 1;
    elsif review_row.source='migration' then
      select l.dest_id into destination from flowme_private.tu_migration_ledger_v1 l
        where l.owner_id=actor and l.migration_id=migration_key and l.doc_id=review_row.doc_id and l.line_index=review_row.line_index
          and l.line_id=review_row.line_id and l.raw=review_row.raw and l.dest in ('task','subtask','task-memo','field');
      select t.* into target_row from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=destination and t.deleted_at is null;
    end if;
    op:=jsonb_build_object('opId','op-'||gen_random_uuid(),'id',coalesce(target_row.id,'memo-'||gen_random_uuid()),'at',sent_ms);
    if target_row.id is null then
      op:=op||jsonb_build_object('kind','memo.put','row',jsonb_build_object('body',review_row.raw,'day',decision_value->>'day','folder_id',decision_value->>'folderId'));
    elsif mode='memo' then
      next_memo:=concat_ws(E'\n',target_row.memo,review_row.raw);
      op:=op||jsonb_build_object('kind','task.set','base',target_row.seq,'group','memo','value',jsonb_build_object('memo',next_memo));
    elsif mode='folder' then
      op:=op||jsonb_build_object('kind','task.set','base',target_row.seq,'group','folder','value',jsonb_build_object('folder_id',decision_value->>'folderId'));
    else
      op:=op||jsonb_build_object('kind','task.move','base',target_row.seq,'today',(now() at time zone 'Asia/Seoul')::date,'sort_key',target_row.sort_key,
        'to',jsonb_build_object('do_unit','day','do_date',decision_value->>'day','do_time',target_row.do_time));
    end if;
    high:=high+1;
    outcome:=flowme_private.tu_operation_internal_v1(op,jsonb_build_object('s',high,'t',sent_ms,'d','migration-review'));
    if outcome->>'result' is null or outcome->>'result' not in ('applied','noop') then raise exception using errcode='TU004',message='review-changed';end if;
    high:=greatest(high,(outcome->>'high')::bigint);
    insert into flowme_private.tu_ops_v1(owner_id,op_id,cmd_id,batch_id,epoch,seq,device_id,kind,entity_id,payload,result,effect,client_at)
      values(actor,op->>'opId','cmd-'||gen_random_uuid(),'batch-'||gen_random_uuid(),account_epoch,high,'migration-review',op->>'kind',op->>'id',op,outcome->>'result',outcome->'effect',to_timestamp(sent_ms/1000.0));
  end if;
  update flowme_private.tu_review_items_v1 r set state=case mode when 'keep' then 'kept' else 'resolved' end,resolution=decision_value,seq=high+1,resolved_at=now()
    where r.owner_id=actor and r.migration_id=migration_key and r.id=review_key;
  return high+1;
end;
$fn$;
revoke all on function flowme_private.tu_migration_review_v1(text,text,jsonb,bigint,integer) from public, anon, authenticated, service_role;

create function flowme_private.tu_migration_act_v1(input_body jsonb)
returns jsonb language plpgsql volatile security invoker set search_path=''
as $fn$
declare actor uuid:=auth.uid(); mode text:=input_body->>'kind'; migration_key text:=input_body->>'id'; acc flowme_private.tu_accounts_v1%rowtype;
  fence jsonb; exported jsonb; high bigint;
begin
  select a.* into acc from flowme_private.tu_accounts_v1 a where a.owner_id=actor for update;
  if not found or acc.migration_id is distinct from migration_key or migration_key is null then raise exception using errcode='TU004',message='not-moved';end if;
  if mode='return' then
    if (flowme_private.tu_migration_info_v1()->>'legacyClosed')::boolean then
      raise exception using errcode='TU004',message='return-closed';
    end if;
    if not flowme_private.tu_keys_internal_v1(input_body,array['kind','id','expectedCursor','exportDigest'])
      or not flowme_private.tu_uint_internal_v1(input_body->'expectedCursor') then raise exception using errcode='TU004',message='invalid';end if;
    fence:=jsonb_build_object('cursor',input_body->'expectedCursor','digest',input_body->'exportDigest');
    if acc.state='returned' and exists(select 1 from flowme_private.tu_migrations_v1 m where m.owner_id=actor and m.id=migration_key and m.return_fence=fence)
      then return flowme_private.tu_migration_info_v1();end if;
    if acc.state<>'moved' then raise exception using errcode='TU004',message='not-moved';end if;
    if acc.return_until is null or clock_timestamp()>=acc.return_until then raise exception using errcode='TU004',message='return-expired';end if;
    exported:=flowme_private.tu_migration_changes_v1(migration_key);
    if exported->'cursor' is distinct from fence->'cursor' or exported->'digest' is distinct from fence->'digest'
      then raise exception using errcode='TU004',message='export-changed';end if;
    update flowme_private.tu_migrations_v1 m set status='returned',returned_at=now(),return_fence=fence where m.owner_id=actor and m.id=migration_key;
    update flowme_private.tu_accounts_v1 a set state='returned',updated_at=now() where a.owner_id=actor;
  elsif acc.state<>'moved' then raise exception using errcode='TU004',message='not-moved';
  else
    if mode='device' and flowme_private.tu_keys_internal_v1(input_body,array['kind','id','lines']) then
      high:=flowme_private.tu_migration_device_v1(migration_key,input_body->'lines',acc.seq);
    elsif mode='review' and flowme_private.tu_keys_internal_v1(input_body,array['kind','id','reviewId','decision']) then
      high:=flowme_private.tu_migration_review_v1(migration_key,input_body->>'reviewId',input_body->'decision',acc.seq,acc.epoch);
    else raise exception using errcode='TU004',message='invalid';end if;
    if high>acc.seq then update flowme_private.tu_accounts_v1 a set seq=high,updated_at=now() where a.owner_id=actor;end if;
  end if;
  return flowme_private.tu_migration_info_v1();
end;
$fn$;
revoke all on function flowme_private.tu_migration_act_v1(jsonb) from public, anon, authenticated, service_role;

create function flowme_private.tu_migrate_action_v1(action_text text, proof text)
returns jsonb language plpgsql volatile security definer set search_path=''
as $fn$
declare actor uuid:=auth.uid(); input_body jsonb; value_out jsonb;
begin
  if actor is null or flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
  if flowme_private.tu_migration_proof_v1('action',action_text,proof) is not true then return '{"ok":false,"reason":"forbidden"}';end if;
  input_body:=action_text::jsonb;
  perform 1 from flowme_private.tu_accounts_v1 a where a.owner_id=actor for update;
  if flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
  value_out:=flowme_private.tu_migration_act_v1(input_body);
  if flowme_private.live_session_v1() is not true then raise exception using errcode='TU004',message='unauthenticated';end if;
  return jsonb_build_object('ok',true,'value',value_out);
exception when sqlstate 'TU004' then return jsonb_build_object('ok',false,'reason',sqlerrm);
  when sqlstate 'TU001' or data_exception or integrity_constraint_violation then return '{"ok":false,"reason":"review-changed"}';
end;
$fn$;
revoke all on function flowme_private.tu_migrate_action_v1(text,text) from public, anon, authenticated, service_role;

create function public.flowme_tu_migrate_read_v1(action text)
returns jsonb language sql stable security invoker set search_path=''
as $rpc$ select flowme_private.tu_migrate_read_v1(action); $rpc$;
revoke all on function public.flowme_tu_migrate_read_v1(text) from public, anon, authenticated, service_role;
grant execute on function public.flowme_tu_migrate_read_v1(text) to authenticated;
grant execute on function flowme_private.tu_migrate_read_v1(text) to authenticated;

create function public.flowme_tu_migrate_commit_v1(commit_text text, proof text)
returns jsonb language sql volatile security invoker set search_path=''
as $rpc$ select flowme_private.tu_migrate_commit_v1(commit_text,proof); $rpc$;
revoke all on function public.flowme_tu_migrate_commit_v1(text,text) from public, anon, authenticated, service_role;
grant execute on function public.flowme_tu_migrate_commit_v1(text,text) to authenticated;
grant execute on function flowme_private.tu_migrate_commit_v1(text,text) to authenticated;

create function public.flowme_tu_migrate_action_v1(action_text text, proof text)
returns jsonb language sql volatile security invoker set search_path=''
as $rpc$ select flowme_private.tu_migrate_action_v1(action_text,proof); $rpc$;
revoke all on function public.flowme_tu_migrate_action_v1(text,text) from public, anon, authenticated, service_role;
grant execute on function public.flowme_tu_migrate_action_v1(text,text) to authenticated;
grant execute on function flowme_private.tu_migrate_action_v1(text,text) to authenticated;

create function flowme_private.tu_migration_interval_date_v1(series jsonb, target_day date)
returns boolean language plpgsql stable security invoker set search_path=''
as $fn$
declare actor uuid:=auth.uid(); start_day date:=(series->>'start_date')::date; frequency text:=series#>>'{rule,freq}';
  stride int:=(series#>>'{rule,interval}')::int; remaining int:=(series#>>'{ends,count}')::int;
  previous_day date; finished int; month_span int; term int; steps int; month_date date; threshold int; offset_days int;
begin
  if target_day>=start_day and exists(select 1 from flowme_private.tu_occurrences_v1 o
    where o.owner_id=actor and o.repeat_id=series->>'id' and o.day=target_day and o.deleted_at is null) then return true;end if;
  if target_day<start_day or series->>'deleted_at' is not null or target_day>=(series->>'stopped_on')::date
    or target_day>(series#>>'{ends,date}')::date or stride is null or stride<1 then return false;end if;
  select q.anchor,q.done_count into previous_day,finished from (
    select coalesce(o.done_on,o.day) as anchor,count(*) over() as done_count,o.day from flowme_private.tu_occurrences_v1 o
      where o.owner_id=actor and o.repeat_id=series->>'id' and o.deleted_at is null and o.status='done' and o.day>=start_day
  ) q order by q.day desc limit 1;
  if previous_day is not null then
    start_day:=case when frequency='monthly' then (previous_day+make_interval(months=>stride))::date
      else previous_day+stride*(case frequency when 'weekly' then 7 else 1 end) end;
    remaining:=remaining-finished;
  end if;
  if target_day<start_day then return false;end if;
  if frequency in ('daily','weekly') then
    stride:=stride*case frequency when 'weekly' then 7 else 1 end;offset_days:=target_day-start_day;
    return offset_days%stride=0 and (remaining is null or offset_days/stride<remaining);
  end if;
  if frequency<>'monthly' then return false;end if;
  month_span:=12*(extract(year from target_day)-extract(year from start_day))::int
    +(extract(month from target_day)-extract(month from start_day))::int;
  if month_span%stride<>0 then return false;end if;
  steps:=month_span/stride;
  if remaining is not null and steps>=remaining then return false;end if;
  -- Every transition clamps the previous date. Gregorian month lengths cycle after 4,800 months.
  threshold:=extract(day from start_day)::int;
  for term in 1..least(steps,4800) loop
    exit when threshold<=28;
    month_date:=(date_trunc('month',start_day)+make_interval(months=>term*stride+1)-interval '1 day')::date;
    threshold:=least(threshold,extract(day from month_date)::int);
  end loop;
  return extract(day from target_day)::int=threshold;
end;
$fn$;
revoke all on function flowme_private.tu_migration_interval_date_v1(jsonb,date) from public, anon, authenticated, service_role;


create or replace function flowme_private.tu_repeat_valid_stage3(r jsonb)
returns boolean language plpgsql immutable security invoker set search_path = ''
as $body$
declare rule jsonb:=r->'rule'; f text:=rule->>'freq'; ending jsonb:=r->'ends'; items jsonb:=coalesce(r->'checklist','[]'); a jsonb; v jsonb;
begin
  if rule ? 'interval' then
    if not flowme_private.tu_uint_internal_v1(rule->'interval') or f not in ('daily','weekly','monthly')
      or (rule->>'interval')::numeric not between 1 and (case f when 'daily' then 365 when 'weekly' then 52 else 24 end)
      or rule ?| array['period_only','nth'] or f='weekly' and jsonb_array_length(rule->'weekdays')<>1 then return false;end if;
    return flowme_private.tu_repeat_valid_stage3(jsonb_set(r,'{rule}',rule-'interval'));
  end if;
  if not flowme_private.tu_keys_internal_v1(r,array['title','rule','ends','start_date'],array['memo','folder_id','time','checklist','notify_off'])
    or not flowme_private.tu_text_internal_v1(r->'title',1,2000) or r->>'title' ~ '[\r\n]'
    or not flowme_private.tu_date_internal_v1(r->'start_date') or r->>'start_date' is null
    or (r ? 'memo' and r->>'memo' is not null and not flowme_private.tu_text_internal_v1(r->'memo',0,20000))
    or (r ? 'time' and r->>'time' is not null and r->>'time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,6})?)?$')
    or (r ? 'notify_off' and jsonb_typeof(r->'notify_off') is distinct from 'boolean')
    or jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items)>500 then return false; end if;
  for a in select value from jsonb_array_elements(items) loop
    if not flowme_private.tu_keys_internal_v1(a,array['id','title']) or not flowme_private.tu_text_internal_v1(a->'id',1,160)
       or not flowme_private.tu_text_internal_v1(a->'title',1,2000) or a->>'title' ~ '[\r\n]' then return false; end if;
  end loop;
  if (select count(distinct e->>'id') from jsonb_array_elements(items)e)<>jsonb_array_length(items) then return false; end if;
  if ending->>'kind'='none' then
    if not flowme_private.tu_keys_internal_v1(ending,array['kind']) then return false; end if;
  elsif ending->>'kind'='until' then
    if not flowme_private.tu_keys_internal_v1(ending,array['kind','date']) or not flowme_private.tu_date_internal_v1(ending->'date')
      or ending->>'date' is null or ending->>'date'<r->>'start_date' then return false; end if;
  elsif ending->>'kind'='count' then
    if not flowme_private.tu_keys_internal_v1(ending,array['kind','count']) or not flowme_private.tu_uint_internal_v1(ending->'count')
      or (ending->>'count')::numeric not between 1 and 1000000 then return false; end if;
  else return false; end if;
  if f in ('daily','weekdays') then return flowme_private.tu_keys_internal_v1(rule,array['freq']); end if;
  if f in ('weekly','monthly') and rule->'period_only'='true'::jsonb then return flowme_private.tu_keys_internal_v1(rule,array['freq','period_only']); end if;
  if f='weekly' then
    a:=rule->'weekdays';
    return flowme_private.tu_keys_internal_v1(rule,array['freq','weekdays']) and jsonb_typeof(a)='array' and jsonb_array_length(a) between 1 and 7
      and not exists(select 1 from jsonb_array_elements(a)e where jsonb_typeof(e)<>'number' or e::text !~ '^[1-7]$')
      and (select count(distinct e) from jsonb_array_elements(a)e)=jsonb_array_length(a);
  end if;
  if f='monthly' and rule ? 'nth' then
    v:=rule->'nth';
    return flowme_private.tu_keys_internal_v1(rule,array['freq','nth']) and flowme_private.tu_keys_internal_v1(v,array['week','weekday'])
      and (v->'week')::text ~ '^(-1|[1-5])$' and (v->'weekday')::text ~ '^[1-7]$';
  end if;
  return f in ('monthly','yearly') and flowme_private.tu_uint_internal_v1(rule->'month_day') and (rule->>'month_day')::int between 1 and 31
    and (f='monthly' and flowme_private.tu_keys_internal_v1(rule,array['freq','month_day'])
      or f='yearly' and flowme_private.tu_keys_internal_v1(rule,array['freq','month','month_day'])
        and flowme_private.tu_uint_internal_v1(rule->'month') and (rule->>'month')::int between 1 and 12);
exception when data_exception then return false;
end;
$body$;

create or replace function flowme_private.tu_matches_stage3(r jsonb, target date)
returns boolean language plpgsql stable security invoker set search_path = ''
as $body$
declare
  first_day date:=(r->>'start_date')::date; rule jsonb:=r->'rule'; f text:=rule->>'freq';
  count_limit integer:=(r#>>'{ends,count}')::int; hits integer:=0; chosen int[]; delta int; i int;
  m date; m_last date; candidate date; ordinal int:=(rule#>>'{nth,week}')::int; wd int:=(rule#>>'{nth,weekday}')::int;
begin
  if rule ? 'interval' then return flowme_private.tu_migration_interval_date_v1(r,target);end if;
  if r is null or target<first_day or r->>'deleted_at' is not null or target>=(r->>'stopped_on')::date
    or target>(r#>>'{ends,date}')::date then return false; end if;
  if f in ('daily','weekdays','weekly') then
    chosen:=case when f='daily' then array[1,2,3,4,5,6,7] when f='weekdays' then array[1,2,3,4,5]
      when rule->'period_only'='true'::jsonb then array[1] else array(select x::int from jsonb_array_elements_text(rule->'weekdays') x) end;
    if not extract(isodow from target)::int=any(chosen) then return false; end if;
    if count_limit is null then return true; end if;
    delta:=target-first_day+1;hits:=(delta/7)*cardinality(chosen);
    for i in 0..(delta%7)-1 loop
      if extract(isodow from first_day+i)::int=any(chosen) then hits:=hits+1;end if;
    end loop;
    return hits<=count_limit;
  end if;
  -- Count-limited fifth weekdays can skip a month. Only visit month boundaries.
  m:=date_trunc('month',case when count_limit is null then target else first_day end)::date;
  while m<=target loop
    if f<>'yearly' or extract(month from m)::int=(rule->>'month')::int then
      m_last:=(m+interval '1 month'-interval '1 day')::date;
      if rule->'period_only'='true'::jsonb then candidate:=m;
      elsif ordinal=-1 then candidate:=m_last-(extract(isodow from m_last)::int-wd+7)%7;
      elsif ordinal is not null then candidate:=m+(wd-extract(isodow from m)::int+7)%7+7*(ordinal-1);
      else candidate:=m+least((rule->>'month_day')::int,extract(day from m_last)::int)-1;end if;
      if candidate<=m_last and candidate>=first_day then
        hits:=hits+1;
        if hits>count_limit then return false; end if;
        if candidate=target then return true; end if;
      end if;
    end if;
    m:=(m+interval '1 month')::date;
  end loop;
  return false;
end;
$body$;


-- End 20261118144806_flowme_tu_migration_v1
-- Install 20261118144807_flowme_tu_legacy_guard_v1
-- Apply after the stage 4 migration RPC and before enabling the migration screen.
set local lock_timeout='2s';
-- CREATE FUNCTION below makes the installing role its definer. Exercise the exact
-- locked read without touching any account before attaching a trigger to legacy writes.
do $preflight$
begin
  if pg_catalog.row_security_active('flowme_private.tu_accounts_v1'::regclass) then
    raise exception 'Legacy guard owner must be able to bypass RLS on tu_accounts_v1';
  end if;
  perform 1 from flowme_private.tu_accounts_v1 a where a.owner_id is null and a.state='moved' limit 0 for share;
end;
$preflight$;
create function flowme_private.tu_legacy_guard_v1()
returns trigger language plpgsql volatile security definer set search_path='' set row_security=off
as $guard$
begin
  if new.account is distinct from old.account then
    -- A forced RLS policy can hide all rows from a function owner without BYPASSRLS.
    if pg_catalog.row_security_active('flowme_private.tu_accounts_v1'::regclass) then
      raise exception using errcode='TU005',message='legacy-guard-unavailable';
    end if;
    perform 1 from flowme_private.tu_accounts_v1 a where a.owner_id=old.owner_id and a.state='moved' for share;
    if found then raise exception using errcode='TU004',message='legacy-write-blocked';end if;
  end if;
  return new;
exception when insufficient_privilege then raise exception using errcode='TU005',message='legacy-guard-unavailable';
end;
$guard$;
revoke all on function flowme_private.tu_legacy_guard_v1() from public, anon, authenticated, service_role;

-- End 20261118144807_flowme_tu_legacy_guard_v1
-- Install 20261118152537_flowme_tu_backup_v1
-- Read-only, portable TU snapshot. All relation reads share the caller's statement snapshot.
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

-- End 20261118152537_flowme_tu_backup_v1
-- Install 20261119160300_flowme_tu_flows_v1
-- Stage 6. The publishable read remains inaccessible to anon until separate approval.
set local lock_timeout='2s';
create table flowme_private.tu_flows_v1 (
 owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade,
 id text not null check(id ~ '^flow-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
 source_folder_id text not null,current_version_id text,archived boolean not null default false,derived_from jsonb,
 seq bigint not null,created_at timestamptz not null,updated_at timestamptz not null,
 primary key(owner_id,id), unique(id)
);
create table flowme_private.tu_flow_versions_v1 (
 owner_id uuid not null, flow_id text not null,id text not null check(id ~ '^fver-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
 number integer not null check(number>0),status text not null check(status in ('draft','published')),
 title text not null,summary text not null,anchor jsonb not null,steps jsonb not null,source jsonb not null,author_label text not null,ext jsonb not null,
 seq bigint not null,created_at timestamptz not null,published_at timestamptz,
 primary key(owner_id,id), unique(flow_id,number),unique(owner_id,flow_id,id),
 foreign key(owner_id,flow_id) references flowme_private.tu_flows_v1(owner_id,id) on delete cascade,
 check ((status='published')=(published_at is not null)),check(jsonb_typeof(steps)='array' and jsonb_array_length(steps)<=500)
);
create unique index tu_flow_one_draft_v1 on flowme_private.tu_flow_versions_v1(owner_id,flow_id) where status='draft';
alter table flowme_private.tu_flows_v1 add constraint tu_flow_current_version_v1 foreign key(owner_id,id,current_version_id)
 references flowme_private.tu_flow_versions_v1(owner_id,flow_id,id) deferrable initially deferred;
alter table flowme_private.tu_flows_v1 enable row level security;
alter table flowme_private.tu_flows_v1 force row level security;
alter table flowme_private.tu_flow_versions_v1 enable row level security;
alter table flowme_private.tu_flow_versions_v1 force row level security;
revoke all on table flowme_private.tu_flows_v1,flowme_private.tu_flow_versions_v1 from public,anon,authenticated,service_role;

create function flowme_private.tu_flow_immutable_v1() returns trigger language plpgsql security invoker set search_path=''
as $fn$ begin
  if old.status='published' and exists(select 1 from flowme_private.tu_accounts_v1 a where a.owner_id=old.owner_id) then
    raise exception using errcode='23514',message='immutable-version';
  end if;
  if tg_op='DELETE' then return old;end if;return new;
end;$fn$;
revoke all on function flowme_private.tu_flow_immutable_v1() from public,anon,authenticated,service_role;
create trigger tu_flow_immutable_v1 before delete or update on flowme_private.tu_flow_versions_v1 for each row execute function flowme_private.tu_flow_immutable_v1();

-- An explicit projection applies equally to the source read of an authenticated importer and anonymous SSR.
create function flowme_private.tu_flow_project_v1(source_flow text,source_version text)
returns jsonb language sql stable security invoker set search_path=''
as $pub$
 select jsonb_build_object('flowId',h.id,'versionId',v.id,'number',v.number,'publishedAt',v.published_at,
   'title',v.title,'summary',v.summary,'anchor',v.anchor,'authorLabel',v.author_label,
   'source',jsonb_build_object('kind',v.source->>'kind','label',v.source->>'label','url',v.source->>'url'),
   'steps',coalesce((select jsonb_agg(jsonb_build_object('id',j.s->>'id','title',j.s->>'title','description',j.s->>'description',
    'completion',j.s->>'completion','sourceUrl',j.s->>'sourceUrl','caution',j.s->>'caution',
    'when',jsonb_build_object('unit',j.s#>>'{when,unit}','offset',j.s#>'{when,offset}'),'time',j.s->>'time','dueOffset',j.s->'dueOffset',
    'subchecks',coalesce((select jsonb_agg(jsonb_build_object('id',c.x->>'id','title',c.x->>'title') order by c.n)
      from jsonb_array_elements(j.s->'subchecks') with ordinality c(x,n)),'[]'::jsonb),
    'repeat',case when jsonb_typeof(j.s->'repeat')='object' then jsonb_build_object('count',j.s#>'{repeat,count}','untilOffset',j.s#>'{repeat,untilOffset}',
      'rule',(select jsonb_object_agg(k.key,case when k.key='nth' then jsonb_build_object('week',k.value->'week','weekday',k.value->'weekday') else k.value end)
        from jsonb_each(j.s#>'{repeat,rule}') k where k.key in ('freq','interval','weekdays','month_day','nth','month','period_only'))) end
    ) order by j.n) from jsonb_array_elements(v.steps) with ordinality j(s,n)),'[]'::jsonb))
 from flowme_private.tu_flows_v1 h join flowme_private.tu_flow_versions_v1 v on v.owner_id=h.owner_id and v.flow_id=h.id
 where h.id=source_flow and not h.archived and v.status='published' and v.id=h.current_version_id
   and (source_version is null or source_version=v.id);
$pub$;
revoke all on function flowme_private.tu_flow_project_v1(text,text) from public,anon,authenticated,service_role;
create function flowme_private.tu_flow_public_v1(flow_id text,version_id text) returns jsonb language sql stable security definer set search_path='' set row_security=off
as $pub$ select flowme_private.tu_flow_project_v1(flow_id,version_id);$pub$;
create function public.flowme_tu_flow_public_v1(flow_id text,version_id text default null) returns jsonb language sql stable security invoker set search_path=''
as $pub$ select flowme_private.tu_flow_public_v1(flow_id,version_id);$pub$;
revoke all on function flowme_private.tu_flow_public_v1(text,text),public.flowme_tu_flow_public_v1(text,text) from public,anon,authenticated,service_role;

create function flowme_private.tu_flow_read_v1(request_key text,source_flow text,source_version text)
returns jsonb language plpgsql stable security definer set search_path='' set row_security=off
as $read$
declare actor uuid:=auth.uid(); account_row flowme_private.tu_accounts_v1%rowtype; snapshot jsonb;receipt jsonb;
begin
 if actor is null or flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
 select a.* into account_row from flowme_private.tu_accounts_v1 a where a.owner_id=actor;
 select jsonb_build_object('state',coalesce(account_row.state,'legacy'),'epoch',coalesce(account_row.epoch,0),'cursor',coalesce(account_row.seq,0),
  'heads',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_flows_v1 r where r.owner_id=actor),'[]'::jsonb),
  'versions',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_flow_versions_v1 r where r.owner_id=actor),'[]'::jsonb),
  'imports',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_flow_imports_v1 r where r.owner_id=actor and jsonb_typeof(r.flow_ref->'flow')='object'),'[]'::jsonb),
  'repeatableFlows',coalesce((select jsonb_agg(h.id) from flowme_private.tu_flows_v1 h where not h.archived and h.current_version_id is not null
    and exists(select 1 from flowme_private.tu_flow_imports_v1 r where r.owner_id=actor and r.flow_ref#>>'{flow,flowId}'=h.id)),'[]'::jsonb),
  'folders',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_folders_v1 r where r.owner_id=actor),'[]'::jsonb),
  'tasks',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_tasks_v1 r where r.owner_id=actor),'[]'::jsonb),
  'repeats',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_repeats_v1 r where r.owner_id=actor),'[]'::jsonb),
  'occurrences',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_occurrences_v1 r where r.owner_id=actor),'[]'::jsonb),
  'dayMemos',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_day_memos_v1 r where r.owner_id=actor),'[]'::jsonb),
  'dayRecords',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_day_records_v1 r where r.owner_id=actor),'[]'::jsonb)) into snapshot;
 select jsonb_build_object('hash',o.payload->>'hash','outcome',o.effect) into receipt from flowme_private.tu_ops_v1 o
  where o.owner_id=actor and o.epoch=account_row.epoch and o.op_id='flow-action-'||request_key and o.device_id='flow';
 if flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
 return jsonb_build_object('ok',true,'subject',actor,'snapshot',snapshot,'receipt',receipt,
  'published',case when account_row.state='moved' then flowme_private.tu_flow_project_v1(source_flow,source_version) end);
end;$read$;
create function public.flowme_tu_flow_read_v1(request_key text,source_flow text,source_version text) returns jsonb
 language sql stable security invoker set search_path='' as $sql$select flowme_private.tu_flow_read_v1(request_key,source_flow,source_version);$sql$;
revoke all on function flowme_private.tu_flow_read_v1(text,text,text),public.flowme_tu_flow_read_v1(text,text,text) from public,anon,authenticated,service_role;
grant execute on function flowme_private.tu_flow_read_v1(text,text,text),public.flowme_tu_flow_read_v1(text,text,text) to authenticated;
create function flowme_private.tu_flow_publish_v1(command_text text,proof text)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=off
as $write$
declare
 actor uuid:=auth.uid(); secret_bytes bytea; c jsonb; p jsonb; data_rows jsonb; request_hash text; receipt_key text;
 account_row flowme_private.tu_accounts_v1%rowtype; prior flowme_private.tu_ops_v1%rowtype; key_flow text; key_ver text; next_seq bigint;
begin
 if actor is null or flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
 if command_text is null or octet_length(command_text)>16000000 or proof is null or proof !~ '^[0-9a-f]{64}$' then return '{"ok":false,"reason":"invalid"}';end if;
 select k.secret_key into secret_bytes from flowme_private.alpha_command_signing_keys_v1 k where k.id;
 if secret_bytes is null or encode(extensions.hmac(convert_to(actor::text||E'\nflowme-tu-flow/1\n'||command_text,'UTF8'),secret_bytes,'sha256'),'hex')<>proof then return '{"ok":false,"reason":"invalid"}';end if;
 c:=command_text::jsonb;p:=c->'plan';data_rows:=p->'rows';request_hash:=c->>'hash';receipt_key:='flow-action-'||(c->>'requestId');
 if coalesce(c->>'requestId','') !~ '^[A-Za-z0-9_-]{1,140}$' or coalesce(request_hash,'') !~ '^[0-9a-f]{64}$'
 or p->>'to' is null or coalesce(c->>'kind','') not in
 ('draft.create','draft.save','draft.discard','flow.publish','flow.withdraw','import.create','import.again','import.pause','import.resume','import.anchor','import.move','import.undo','import.restore','import.resetPush')
 then return '{"ok":false,"reason":"invalid"}';end if;
 select a.* into account_row from flowme_private.tu_accounts_v1 a where a.owner_id=actor for update;
 if not found or account_row.state<>'moved' then return '{"ok":false,"reason":"not-enabled"}';end if;
 if account_row.epoch is distinct from (p->>'epoch')::integer then return '{"ok":false,"reason":"epoch-mismatch"}';end if;
 select o.* into prior from flowme_private.tu_ops_v1 o where o.owner_id=actor and o.op_id=receipt_key;
 if found then
  if prior.payload->>'hash' is distinct from request_hash or prior.kind is distinct from c->>'kind' or prior.epoch<>account_row.epoch or prior.device_id<>'flow'
    then return '{"ok":false,"reason":"idempotency-conflict"}';end if;
  return jsonb_build_object('ok',true,'subject',actor,'replay',true);
 end if;
 next_seq:=(p->>'to')::bigint;
 if account_row.seq is distinct from (p->>'from')::bigint or next_seq<=account_row.seq then return '{"ok":false,"reason":"stale"}';end if;
 if c->>'kind' in ('import.create','import.again') then
  key_flow:=p#>>'{publication,id}';key_ver:=p#>>'{publication,version}';
  -- Lock the source through commit. A repeated run uses the importer's private copy while its source is public.
  perform 1 from flowme_private.tu_flows_v1 h join flowme_private.tu_flow_versions_v1 v
    on v.flow_id=h.id and v.id=h.current_version_id and v.status='published'
    where h.id=key_flow and not h.archived and (c->>'kind'='import.again' or h.current_version_id=key_ver) for share of h;
  if not found then return '{"ok":false,"reason":"not-found"}';end if;
 end if;
 delete from flowme_private.tu_flow_versions_v1 v where v.owner_id=actor and v.status='draft'
  and v.id in (select jsonb_array_elements_text(p->'removedDrafts'));
 insert into flowme_private.tu_flows_v1(owner_id,id,source_folder_id,current_version_id,archived,derived_from,seq,created_at,updated_at)
  select actor,r.id,r.source_folder_id,r.current_version_id,r.archived,r.derived_from,r.seq,r.created_at,r.updated_at
  from jsonb_populate_recordset(null::flowme_private.tu_flows_v1,data_rows->'heads') r
  on conflict(owner_id,id) do update set source_folder_id=excluded.source_folder_id,current_version_id=excluded.current_version_id,archived=excluded.archived,derived_from=excluded.derived_from,seq=excluded.seq,updated_at=excluded.updated_at;
 insert into flowme_private.tu_flow_versions_v1(owner_id,id,flow_id,number,status,title,summary,anchor,steps,source,author_label,ext,seq,created_at,published_at)
  select actor,r.id,r.flow_id,r.number,r.status,r.title,r.summary,r.anchor,r.steps,r.source,r.author_label,r.ext,r.seq,r.created_at,r.published_at
  from jsonb_populate_recordset(null::flowme_private.tu_flow_versions_v1,data_rows->'versions') r
  on conflict(owner_id,id) do update set flow_id=excluded.flow_id,number=excluded.number,status=excluded.status,title=excluded.title,summary=excluded.summary,anchor=excluded.anchor,steps=excluded.steps,source=excluded.source,author_label=excluded.author_label,ext=excluded.ext,seq=excluded.seq,published_at=excluded.published_at;
 insert into flowme_private.tu_folders_v1(owner_id,id,parent_id,title,color,icon,end_date,pinned,sort_key,closed_on,source,ext,groups,seq,created_at,updated_at,deleted_at,delete_batch)
  select actor,r.id,r.parent_id,r.title,r.color,r.icon,r.end_date,r.pinned,r.sort_key,r.closed_on,r.source,r.ext,r.groups,r.seq,r.created_at,r.updated_at,r.deleted_at,r.delete_batch
  from jsonb_populate_recordset(null::flowme_private.tu_folders_v1,data_rows->'folders') r
  on conflict(owner_id,id) do update set parent_id=excluded.parent_id,title=excluded.title,color=excluded.color,icon=excluded.icon,end_date=excluded.end_date,pinned=excluded.pinned,sort_key=excluded.sort_key,closed_on=excluded.closed_on,source=excluded.source,ext=excluded.ext,groups=excluded.groups,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at,delete_batch=excluded.delete_batch;
 insert into flowme_private.tu_flow_imports_v1(owner_id,id,folder_id,flow_ref,anchor_date,items,paused_at,push_choice,seq,created_at,updated_at)
  select actor,r.id,r.folder_id,r.flow_ref,r.anchor_date,r.items,r.paused_at,r.push_choice,r.seq,r.created_at,r.updated_at
  from jsonb_populate_recordset(null::flowme_private.tu_flow_imports_v1,data_rows->'imports') r
  on conflict(owner_id,id) do update set folder_id=excluded.folder_id,flow_ref=excluded.flow_ref,anchor_date=excluded.anchor_date,items=excluded.items,paused_at=excluded.paused_at,push_choice=excluded.push_choice,seq=excluded.seq,updated_at=excluded.updated_at;
 insert into flowme_private.tu_tasks_v1(owner_id,id,parent_id,folder_id,title,memo,status,percent,done_on,do_unit,do_date,do_time,due_date,wait_since,sort_key,first_date,postpone_count,moved_by_hand,notify_off,repeat_from,origin,own_values,ext,groups,seq,created_at,updated_at,deleted_at,delete_batch)
  select actor,r.id,r.parent_id,r.folder_id,r.title,r.memo,r.status,r.percent,r.done_on,r.do_unit,r.do_date,r.do_time,r.due_date,r.wait_since,r.sort_key,r.first_date,r.postpone_count,r.moved_by_hand,r.notify_off,r.repeat_from,r.origin,r.own_values,r.ext,r.groups,r.seq,r.created_at,r.updated_at,r.deleted_at,r.delete_batch
  from jsonb_populate_recordset(null::flowme_private.tu_tasks_v1,data_rows->'tasks') r
  on conflict(owner_id,id) do update set parent_id=excluded.parent_id,folder_id=excluded.folder_id,title=excluded.title,memo=excluded.memo,status=excluded.status,percent=excluded.percent,done_on=excluded.done_on,do_unit=excluded.do_unit,do_date=excluded.do_date,do_time=excluded.do_time,due_date=excluded.due_date,wait_since=excluded.wait_since,sort_key=excluded.sort_key,first_date=excluded.first_date,postpone_count=excluded.postpone_count,moved_by_hand=excluded.moved_by_hand,notify_off=excluded.notify_off,repeat_from=excluded.repeat_from,origin=excluded.origin,own_values=excluded.own_values,ext=excluded.ext,groups=excluded.groups,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at,delete_batch=excluded.delete_batch;
 insert into flowme_private.tu_day_records_v1(owner_id,task_id,day,percent,moved_to,moved_unit,late_days,memo,do_time,done_subtask_ids,source,ext,at_ms,device_id,seq,created_at,updated_at,deleted_at)
  select actor,r.task_id,r.day,r.percent,r.moved_to,r.moved_unit,r.late_days,r.memo,r.do_time,r.done_subtask_ids,r.source,r.ext,r.at_ms,r.device_id,r.seq,r.created_at,r.updated_at,r.deleted_at
  from jsonb_populate_recordset(null::flowme_private.tu_day_records_v1,coalesce(data_rows->'dayRecords','[]'::jsonb)) r
  on conflict(owner_id,task_id,day) do update set percent=excluded.percent,moved_to=excluded.moved_to,moved_unit=excluded.moved_unit,late_days=excluded.late_days,memo=excluded.memo,do_time=excluded.do_time,done_subtask_ids=excluded.done_subtask_ids,source=excluded.source,ext=excluded.ext,at_ms=excluded.at_ms,device_id=excluded.device_id,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at;
 insert into flowme_private.tu_repeats_v1(owner_id,id,folder_id,title,memo,"time",checklist,rule,start_date,ends,stopped_on,prev_repeat_id,notify_off,origin,ext,groups,delete_batch,seq,created_at,updated_at,deleted_at)
  select actor,r.id,r.folder_id,r.title,r.memo,r."time",r.checklist,r.rule,r.start_date,r.ends,r.stopped_on,r.prev_repeat_id,r.notify_off,r.origin,r.ext,r.groups,r.delete_batch,r.seq,r.created_at,r.updated_at,r.deleted_at
  from jsonb_populate_recordset(null::flowme_private.tu_repeats_v1,data_rows->'repeats') r
  on conflict(owner_id,id) do update set folder_id=excluded.folder_id,title=excluded.title,memo=excluded.memo,"time"=excluded."time",checklist=excluded.checklist,rule=excluded.rule,start_date=excluded.start_date,ends=excluded.ends,stopped_on=excluded.stopped_on,prev_repeat_id=excluded.prev_repeat_id,notify_off=excluded.notify_off,origin=excluded.origin,ext=excluded.ext,groups=excluded.groups,delete_batch=excluded.delete_batch,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at;
 insert into flowme_private.tu_occurrences_v1(owner_id,repeat_id,day,status,percent,"time",title_snapshot,done_on,done_item_ids,detached_task_id,memo,ext,at_ms,device_id,seq,created_at,updated_at,deleted_at)
  select actor,r.repeat_id,r.day,r.status,r.percent,r."time",r.title_snapshot,r.done_on,r.done_item_ids,r.detached_task_id,r.memo,r.ext,r.at_ms,r.device_id,r.seq,r.created_at,r.updated_at,r.deleted_at
  from jsonb_populate_recordset(null::flowme_private.tu_occurrences_v1,data_rows->'occurrences') r
  on conflict(owner_id,repeat_id,day) do update set status=excluded.status,percent=excluded.percent,"time"=excluded."time",title_snapshot=excluded.title_snapshot,done_on=excluded.done_on,done_item_ids=excluded.done_item_ids,detached_task_id=excluded.detached_task_id,memo=excluded.memo,ext=excluded.ext,at_ms=excluded.at_ms,device_id=excluded.device_id,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at;

 update flowme_private.tu_accounts_v1 a set seq=next_seq,updated_at=statement_timestamp() where a.owner_id=actor;
 insert into flowme_private.tu_ops_v1(owner_id,op_id,cmd_id,batch_id,epoch,seq,device_id,kind,entity_id,payload,result,effect,client_at)
 values(actor,receipt_key,receipt_key,receipt_key,account_row.epoch,next_seq,'flow',c->>'kind',coalesce(p#>>'{outcome,flowId}',p#>>'{outcome,importId}'),
 jsonb_build_object('kind',c->>'kind','hash',request_hash),'applied',p->'outcome',null);
 if flowme_private.live_session_v1() is not true then raise insufficient_privilege;end if;
 return jsonb_build_object('ok',true,'subject',actor,'replay',false);
exception when insufficient_privilege then return '{"ok":false,"reason":"unauthenticated"}';
end;$write$;
create function public.flowme_tu_flow_publish_v1(command_text text,proof text) returns jsonb language sql volatile security invoker set search_path=''
as $sql$select flowme_private.tu_flow_publish_v1(command_text,proof);$sql$;
revoke all on function flowme_private.tu_flow_publish_v1(text,text),public.flowme_tu_flow_publish_v1(text,text) from public,anon,authenticated,service_role;
grant execute on function flowme_private.tu_flow_publish_v1(text,text),public.flowme_tu_flow_publish_v1(text,text) to authenticated;

-- Normal task mutations keep their historical dispatcher and result format. Signed flow rescheduling has its own transaction.
alter function flowme_private.tu_operation_internal_v1(jsonb,jsonb) rename to tu_operation_before_flow_v1;
create function flowme_private.tu_operation_internal_v1(op jsonb,mark jsonb) returns jsonb language plpgsql volatile security invoker set search_path=''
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
 if op->>'kind' in ('task.move','conflict.resolve') and exists(
  select 1 from flowme_private.tu_tasks_v1 t join flowme_private.tu_flow_imports_v1 i on i.owner_id=t.owner_id and i.id=t.origin->>'import_id'
   where t.owner_id=actor and t.id=target_id and jsonb_build_array(t.do_unit,t.do_date,t.do_time) is distinct from prior_when and i.flow_ref#>>'{flow,anchor}'='last'
   and i.flow_ref->>'undone'='false' and i.anchor_date<t.do_date)
 then raise exception using errcode='TU001',message='date';end if;
 if op->>'kind' in ('task.move','conflict.resolve') and old_manual is not null then
  if op ? 'undoOf' then select (o.effect->>'manualBefore')::boolean into undo_manual from flowme_private.tu_ops_v1 o where o.owner_id=actor and o.op_id=op->>'undoOf';end if;
  update flowme_private.tu_tasks_v1 t set moved_by_hand=coalesce(undo_manual,true) where t.owner_id=actor and t.id=target_id
    and jsonb_build_array(t.do_unit,t.do_date,t.do_time) is distinct from prior_when
    and exists(select 1 from flowme_private.tu_flow_imports_v1 i where i.owner_id=t.owner_id and i.id=t.origin->>'import_id' and i.flow_ref->>'undone'='false');
  if found then answer:=jsonb_set(answer,'{effect}',coalesce(nullif(answer->'effect','null'::jsonb),'{}'::jsonb)||jsonb_build_object('manualBefore',old_manual));end if;
 end if;
 return answer;
end;$guard$;
revoke all on function flowme_private.tu_operation_internal_v1(jsonb,jsonb) from public,anon,authenticated,service_role;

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


-- End 20261119160300_flowme_tu_flows_v1
-- Install 20261119164000_flowme_tu_account_erase_v1
-- Stage 7. Installing this file grants no account deletion or anonymous receipt access.
set local lock_timeout='2s';
create table flowme_private.tu_erasure_receipts_v1(
 receipt_digest text primary key check(receipt_digest ~ '^[0-9a-f]{64}$'),completed_at timestamptz not null
);
alter table flowme_private.tu_erasure_receipts_v1 enable row level security;
alter table flowme_private.tu_erasure_receipts_v1 force row level security;
revoke all on table flowme_private.tu_erasure_receipts_v1 from public,anon,authenticated,service_role;

-- Replaced only by the separately approved account-erasure permission script.
create function flowme_private.tu_account_erasure_approved_v1() returns boolean language sql stable security invoker set search_path=''
as $closed$ select false;$closed$;
create function flowme_private.tu_account_auth_final_v1() returns void language plpgsql volatile security invoker set search_path=''
as $closed$ begin raise insufficient_privilege;end;$closed$;

create function flowme_private.tu_account_signature_v1(subject text,mode text,raw_text text,signature text)
returns boolean language sql stable security invoker set search_path='' set row_security=off
as $sig$
 select coalesce((select encode(extensions.hmac(convert_to(subject||E'\nflowme-tu-account-'||mode||E'/1\n'||raw_text,'UTF8'),k.secret_key,'sha256'),'hex')=signature
  from flowme_private.alpha_command_signing_keys_v1 k where k.id and mode in ('delete','status')),false);
$sig$;

-- Only independently owned editions with no surviving reference may be removed from the old shared repository.
create function flowme_private.tu_account_legacy_plan_v1() returns jsonb language plpgsql stable security invoker set search_path='' set row_security=off
as $old$
declare actor uuid:=auth.uid();owner_alias text;current_repo jsonb;projected jsonb;refs jsonb;flow_ids text[];ref_ids text[];ref text;heads jsonb;
begin
 select i.public_actor_id into owner_alias from flowme_private.alpha_social_identities_v1 i where i.owner_id=actor;
 select s.repository into current_repo from flowme_private.alpha_social_state_v1 s where s.id;
 if current_repo is null or flowme_private.alpha_social_repository_shape_v1(current_repo) is not true then return null;end if;
 select coalesce(array_agg(f.r->>'id' order by f.r->>'id'),'{}'),coalesce(jsonb_agg(f.r order by f.r->>'id'),'[]') into flow_ids,heads from jsonb_array_elements(current_repo->'flows') f(r) where f.r->>'ownerId'=owner_alias;
 if exists(select 1 from jsonb_array_elements(current_repo->'versions') v(r) where v.r->>'flowId'=any(flow_ids) and v.r->>'createdBy' is distinct from owner_alias)
  or exists(select 1 from jsonb_array_elements(current_repo->'flows') f(r) where f.r->>'id'=any(flow_ids) and not exists(
   select 1 from jsonb_array_elements(current_repo->'versions') v(r) where v.r->>'flowId'=f.r->>'id' and v.r->>'id'=f.r->>'currentVersionId')) then return null;end if;
 select coalesce(array_agg(v.r->>'id'),'{}')||flow_ids into ref_ids from jsonb_array_elements(current_repo->'versions') v(r) where v.r->>'flowId'=any(flow_ids);
 select jsonb_build_array(coalesce(jsonb_agg(v.r order by v.n) filter(where v.r->>'flowId'=any(flow_ids)),'[]')) into refs
 from jsonb_array_elements(current_repo->'versions') with ordinality v(r,n);
 projected:=jsonb_set(current_repo,'{flows}',(select coalesce(jsonb_agg(f.r order by f.n),'[]') from jsonb_array_elements(current_repo->'flows') with ordinality f(r,n)
   where not (f.r->>'id'=any(flow_ids))));
 projected:=jsonb_set(projected,'{versions}',(select coalesce(jsonb_agg(v.r order by v.n),'[]') from jsonb_array_elements(current_repo->'versions') with ordinality v(r,n)
   where not (v.r->>'flowId'=any(flow_ids))));
 if flowme_private.alpha_social_repository_shape_v1(projected) is not true or strpos(projected::text,actor::text)>0
  or (owner_alias is not null and strpos(projected::text,owner_alias)>0) then return null;end if;
 foreach ref in array ref_ids loop
  if strpos(projected::text,ref)>0 or exists(select 1 from public.flowme_alpha_accounts a where a.owner_id<>actor and strpos(a.account::text,ref)>0)
   or exists(select 1 from flowme_private.alpha_operations_v1 o where o.owner_id<>actor and strpos((to_jsonb(o)-'owner_id')::text,ref)>0)
   or exists(select 1 from flowme_private.alpha_preservation_archives_v1 a where a.owner_id<>actor and (strpos(a.source_raw,ref)>0 or strpos(a.receipt::text,ref)>0))
   or exists(select 1 from flowme_private.tu_migrations_v1 m where m.owner_id<>actor and (strpos(m.snapshot::text,ref)>0 or strpos(m.discarded::text,ref)>0))
   or exists(select 1 from flowme_private.tu_flow_imports_v1 i where i.owner_id<>actor and strpos(i.flow_ref::text,ref)>0)
  then return null;end if;
 end loop;
 return jsonb_build_object('repository',projected,'count',cardinality(flow_ids),'fence',encode(extensions.digest(convert_to(jsonb_build_array(owner_alias,heads,refs)::text,'UTF8'),'sha256'),'hex'));
exception when undefined_table or undefined_column or insufficient_privilege then return null;
end;$old$;
revoke all on function flowme_private.tu_account_legacy_plan_v1() from public,anon,authenticated,service_role;

create function flowme_private.tu_account_scope_v1() returns jsonb language plpgsql stable security invoker set search_path='' set row_security=off
as $scope$
declare actor uuid:=auth.uid();sid uuid:=(auth.jwt()->>'session_id')::uuid;session_at timestamptz;head flowme_private.tu_accounts_v1%rowtype;
 old_account jsonb;legacy_version bigint;old_plan jsonb;
begin
 if actor is null or flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
 select s.created_at into session_at from auth.sessions s where s.id=sid and s.user_id=actor;
 if session_at is null or session_at>clock_timestamp() or session_at<clock_timestamp()-interval '10 minutes' then return '{"ok":false,"reason":"reauth-required"}';end if;
 old_plan:=flowme_private.tu_account_legacy_plan_v1();if old_plan is null then return '{"ok":false,"reason":"data-hold"}';end if;
 select a.* into head from flowme_private.tu_accounts_v1 a where a.owner_id=actor;
 select l.account into old_account from public.flowme_alpha_accounts l where l.owner_id=actor;
 legacy_version:=case when old_account is null then -1 else (old_account->>'revision')::bigint end;
 if legacy_version is null or old_account is not null and jsonb_typeof(old_account#>'{space,text,documents}') is distinct from 'array' then return '{"ok":false,"reason":"data-hold"}';end if;
 return jsonb_build_object('ok',true,'value',jsonb_build_object('owner',actor,'session',sid,'epoch',coalesce(head.epoch,0),'cursor',coalesce(head.seq,0),'legacyRevision',legacy_version,'sourceFence',old_plan->>'fence',
   'counts',jsonb_build_object('tasks',(select count(*) from flowme_private.tu_tasks_v1 t where t.owner_id=actor),
    'folders',(select count(*) from flowme_private.tu_folders_v1 f where f.owner_id=actor),'repeats',(select count(*) from flowme_private.tu_repeats_v1 r where r.owner_id=actor),
    'dayMemos',(select count(*) from flowme_private.tu_day_memos_v1 m where m.owner_id=actor),'publishedFlows',(old_plan->>'count')::integer+(select count(*) from flowme_private.tu_flows_v1 h where h.owner_id=actor and h.current_version_id is not null and not h.archived),
    'legacyDocuments',coalesce(jsonb_array_length(old_account#>'{space,text,documents}'),0))));
exception when undefined_table or undefined_column or insufficient_privilege then return '{"ok":false,"reason":"data-hold"}';
end;$scope$;

-- The Storage API owns object bytes. Unreviewed snapshots, shared content and unknown owner relations need independent disposition.
create function flowme_private.tu_account_clear_v1() returns boolean language plpgsql stable security invoker set search_path='' set row_security=off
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
     'tu_migrations_v1','tu_migration_ledger_v1','tu_review_items_v1','tu_flow_imports_v1','tu_flows_v1','tu_flow_versions_v1')))) then return false;end if;
 -- Unknown children without owner_id can also cascade across the application boundary.
 if exists(select 1 from pg_catalog.pg_constraint k join pg_catalog.pg_class target on target.oid=k.confrelid join pg_catalog.pg_namespace tn on tn.oid=target.relnamespace
   join pg_catalog.pg_class child on child.oid=k.conrelid join pg_catalog.pg_namespace cn on cn.oid=child.relnamespace
   where k.contype='f' and ((tn.nspname='public' and target.relname='flowme_alpha_accounts')
     or (tn.nspname='flowme_private' and (target.relname like 'tu\_%' escape '\' or target.relname in ('alpha_social_identities_v1','alpha_operations_v1','alpha_social_rate_v1','alpha_preservation_archives_v1'))))
     and not (cn.nspname='flowme_private' and child.relname in ('alpha_operations_v1','alpha_official_identities_v1','tu_folders_v1','tu_tasks_v1','tu_day_records_v1','tu_ops_v1',
      'tu_conflicts_v1','tu_repeats_v1','tu_occurrences_v1','tu_day_memos_v1','tu_migrations_v1','tu_migration_ledger_v1','tu_review_items_v1','tu_flow_imports_v1','tu_flows_v1','tu_flow_versions_v1'))) then return false;end if;
 if exists(select 1 from storage.objects o where o.owner_id=actor::text or to_jsonb(o)->>'owner'=actor::text or split_part(o.name,'/',1)=actor::text)
   or exists(select 1 from flowme_private.alpha_social_media_v1 m where m.owner_id=actor) then return false;end if;
 return true;
exception when undefined_table or undefined_column or insufficient_privilege then return false;
end;$clear$;

create function flowme_private.tu_account_prepare_v1() returns jsonb language plpgsql stable security definer set search_path='' set row_security=off
as $prepare$ declare scope jsonb;begin
 if not flowme_private.tu_account_erasure_approved_v1() then return '{"ok":false,"reason":"approval-required"}';end if;
 scope:=flowme_private.tu_account_scope_v1();if scope->>'ok'<>'true' then return scope;end if;
 if flowme_private.tu_account_clear_v1() is not true then return '{"ok":false,"reason":"data-hold"}';end if;return scope;
end;$prepare$;
create function flowme_private.tu_account_redact_v1(archived jsonb,flow_ids text[]) returns jsonb language plpgsql immutable security invoker set search_path=''
as $redact$
declare old_imports jsonb:=archived#>'{rows,imports}';new_imports jsonb;folder_ids text[];old_folders jsonb:=archived#>'{rows,folders}';new_folders jsonb;
 marker constant jsonb:='{"kind":"author-deleted","label":"작성자가 지운 Flow"}';
begin
 if jsonb_typeof(old_imports) is distinct from 'array' then return archived;end if;
 select array_agg(j.r->>'folder_id') into folder_ids from jsonb_array_elements(old_imports) j(r) where j.r#>>'{flow_ref,flow,flowId}'=any(flow_ids);
 if folder_ids is null then return archived;end if;
 select jsonb_agg(case when j.r#>>'{flow_ref,flow,flowId}'=any(flow_ids) then j.r||jsonb_build_object('flow_ref',marker,'items','[]'::jsonb,'paused_at',null,'push_choice',null)
   else j.r end order by j.n) into new_imports from jsonb_array_elements(old_imports) with ordinality j(r,n);
 archived:=jsonb_set(archived,'{rows,imports}',new_imports);
 if jsonb_typeof(old_folders)='array' then
  select coalesce(jsonb_agg(case when j.r->>'id'=any(folder_ids) then j.r||jsonb_build_object('source',marker,'ext',coalesce(j.r->'ext','{}')||'{"flow_paused_at":null}'::jsonb)
   else j.r end order by j.n),'[]'::jsonb) into new_folders from jsonb_array_elements(old_folders) with ordinality j(r,n);
  archived:=jsonb_set(archived,'{rows,folders}',new_folders);
 end if;return archived;
end;$redact$;

create function flowme_private.tu_account_delete_v1(input_text text,signature text) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=off set lock_timeout='3s'
as $erase$
declare actor uuid:=auth.uid();c jsonb;scope jsonb;s jsonb;now_ms bigint;receipt text;flow_ids text[];peer uuid;hi bigint;link record;
 marker constant jsonb:='{"kind":"author-deleted","label":"작성자가 지운 Flow"}';
begin
 if not flowme_private.tu_account_erasure_approved_v1() then return '{"ok":false,"reason":"approval-required"}';end if;
 if actor is null or flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
 if input_text is null or octet_length(input_text)>4096 or not flowme_private.tu_account_signature_v1(actor::text,'delete',input_text,signature)
 then return '{"ok":false,"reason":"invalid"}';end if;
 c:=input_text::jsonb;receipt:=c->>'receipt';
 if not flowme_private.tu_keys_internal_v1(c,array['receipt','session','epoch','cursor','legacyRevision','sourceFence','issued','confirmation','exportChoice'],'{}')
  or receipt !~ '^[0-9a-f]{64}$' or c->>'confirmation' is distinct from '지우기' or coalesce(c->>'exportChoice','') not in ('skip','downloaded')
  then return '{"ok":false,"reason":"invalid"}';end if;
 -- Freeze the participating TU/native, legacy and object writers for one bounded transaction, then re-read all fences.
 lock table flowme_private.tu_accounts_v1 in exclusive mode;
 lock table public.flowme_alpha_accounts,flowme_private.alpha_social_state_v1,flowme_private.alpha_social_media_v1,flowme_private.alpha_operations_v1,flowme_private.alpha_preservation_archives_v1,storage.objects in share row exclusive mode;
 perform 1 from auth.users u where u.id=actor for update;
 if not found then return '{"ok":false,"reason":"unauthenticated"}';end if;
 perform 1 from auth.sessions sess where sess.user_id=actor and sess.id=(c->>'session')::uuid for share;
 scope:=flowme_private.tu_account_scope_v1();if scope->>'ok'<>'true' then return scope;end if;s:=scope->'value';
 if s->>'session' is distinct from c->>'session' then return '{"ok":false,"reason":"reauth-required"}';end if;
 now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 if ((c->>'issued')::bigint between now_ms-300000 and now_ms) is not true then return '{"ok":false,"reason":"expired"}';end if;
 if s->'epoch' is distinct from c->'epoch' or s->'cursor' is distinct from c->'cursor' or s->'legacyRevision' is distinct from c->'legacyRevision' or s->'sourceFence' is distinct from c->'sourceFence'
 then return '{"ok":false,"reason":"changed"}';end if;
 if flowme_private.tu_account_clear_v1() is not true then return '{"ok":false,"reason":"data-hold"}';end if;
 select array_agg(h.id) into flow_ids from flowme_private.tu_flows_v1 h where h.owner_id=actor;
 for peer in select distinct i.owner_id from flowme_private.tu_flow_imports_v1 i where i.owner_id<>actor and i.flow_ref#>>'{flow,flowId}'=any(flow_ids) order by i.owner_id loop
  select a.seq into strict hi from flowme_private.tu_accounts_v1 a where a.owner_id=peer for update;
  for link in select i.id,i.folder_id from flowme_private.tu_flow_imports_v1 i where i.owner_id=peer and i.flow_ref#>>'{flow,flowId}'=any(flow_ids) order by i.id loop
   hi:=hi+1;
   update flowme_private.tu_folders_v1 f set source=marker,ext=f.ext||'{"flow_paused_at":null}'::jsonb,seq=hi,updated_at=statement_timestamp() where f.owner_id=peer and f.id=link.folder_id;
   hi:=hi+1;
   update flowme_private.tu_flow_imports_v1 i set flow_ref=marker,items='[]'::jsonb,paused_at=null,push_choice=null,seq=hi,updated_at=statement_timestamp() where i.owner_id=peer and i.id=link.id;
  end loop;
  update flowme_private.tu_accounts_v1 a set seq=hi,updated_at=statement_timestamp() where a.owner_id=peer;
 end loop;
 with redacted_owners as (
  update flowme_private.tu_migrations_v1 m set discarded=flowme_private.tu_account_redact_v1(m.discarded,flow_ids)
   where m.owner_id<>actor and m.discarded is not null and m.discarded is distinct from flowme_private.tu_account_redact_v1(m.discarded,flow_ids)
   returning m.owner_id
 )
 update flowme_private.tu_accounts_v1 a set seq=a.seq+1,updated_at=statement_timestamp() where a.owner_id in (select x.owner_id from redacted_owners x);
 -- The stage-6 immutable-version trigger allows a cascade only once the native owner row is gone.
 delete from flowme_private.tu_accounts_v1 a where a.owner_id=actor;
 perform flowme_private.tu_account_auth_final_v1();
 if exists(select 1 from auth.users u where u.id=actor) or exists(select 1 from public.flowme_alpha_accounts l where l.owner_id=actor)
  or exists(select 1 from auth.sessions sess where sess.user_id=actor)
  or exists(select 1 from auth.identities i where i.user_id=actor)
  or exists(select 1 from auth.refresh_tokens r where r.user_id::text=actor::text)
  or exists(select 1 from flowme_private.tu_flows_v1 h where h.owner_id=actor) then raise exception using errcode='TU007',message='incomplete';end if;
 delete from flowme_private.tu_erasure_receipts_v1 r where r.completed_at<statement_timestamp()-interval '24 hours';
 insert into flowme_private.tu_erasure_receipts_v1(receipt_digest,completed_at) values(receipt,clock_timestamp());
 return jsonb_build_object('ok',true,'value',jsonb_build_object('state','deleted','receipt',receipt));
exception when foreign_key_violation or insufficient_privilege or sqlstate 'TU007' or undefined_table or undefined_column then return '{"ok":false,"reason":"data-hold"}';
end;$erase$;

-- Called using only the publishable key after the client authenticates its opaque, time-limited ticket at the gateway.
create function flowme_private.tu_account_status_v1(input_text text,signature text) returns jsonb language plpgsql stable security definer set search_path='' set row_security=off
as $status$ declare c jsonb;at_ms bigint:=floor(extract(epoch from statement_timestamp())*1000)::bigint;begin
 if input_text is null or octet_length(input_text)>512 or not flowme_private.tu_account_signature_v1('-','status',input_text,signature)
 then return '{"ok":false,"reason":"invalid"}';end if;
 c:=input_text::jsonb;
 if not flowme_private.tu_keys_internal_v1(c,array['receipt','at'],'{}') or coalesce(c->>'receipt','') !~ '^[0-9a-f]{64}$' or (c->>'at')::bigint not between at_ms-30000 and at_ms+30000 then return '{"ok":false,"reason":"invalid"}';end if;
 return jsonb_build_object('ok',true,'value',exists(select 1 from flowme_private.tu_erasure_receipts_v1 r where r.receipt_digest=c->>'receipt' and r.completed_at>=statement_timestamp()-interval '24 hours'));
end;$status$;
create function public.flowme_tu_account_prepare_v1() returns jsonb language sql stable security invoker set search_path=''
 as $api$ select flowme_private.tu_account_prepare_v1();$api$;
create function public.flowme_tu_account_delete_v1(input_text text,signature text) returns jsonb language sql volatile security invoker set search_path=''
 as $api$ select flowme_private.tu_account_delete_v1(input_text,signature);$api$;
create function public.flowme_tu_account_status_v1(input_text text,signature text) returns jsonb language sql stable security invoker set search_path=''
 as $api$ select flowme_private.tu_account_status_v1(input_text,signature);$api$;
revoke all on function flowme_private.tu_account_erasure_approved_v1() from public,anon,authenticated,service_role;
revoke all on function flowme_private.tu_account_auth_final_v1() from public,anon,authenticated,service_role;
revoke all on function flowme_private.tu_account_signature_v1(text,text,text,text) from public,anon,authenticated,service_role;
revoke all on function flowme_private.tu_account_scope_v1() from public,anon,authenticated,service_role;
revoke all on function flowme_private.tu_account_clear_v1() from public,anon,authenticated,service_role;
revoke all on function flowme_private.tu_account_prepare_v1() from public,anon,authenticated,service_role;
revoke all on function flowme_private.tu_account_redact_v1(jsonb,text[]) from public,anon,authenticated,service_role;
revoke all on function flowme_private.tu_account_delete_v1(text,text) from public,anon,authenticated,service_role;
revoke all on function flowme_private.tu_account_status_v1(text,text) from public,anon,authenticated,service_role;
revoke all on function public.flowme_tu_account_prepare_v1() from public,anon,authenticated,service_role;
revoke all on function public.flowme_tu_account_delete_v1(text,text) from public,anon,authenticated,service_role;
revoke all on function public.flowme_tu_account_status_v1(text,text) from public,anon,authenticated,service_role;
grant execute on function public.flowme_tu_account_prepare_v1(),flowme_private.tu_account_prepare_v1() to authenticated;

-- End 20261119164000_flowme_tu_account_erase_v1
-- Install 20261119164500_flowme_tu_legacy_close_v1
-- Installing this file leaves the legacy writer open. Activation is a separate,
-- administrator-only call against one explicitly pinned, completed migration.
set local lock_timeout='2s';

create table flowme_private.tu_legacy_close_control_v1 (
  singleton boolean primary key check(singleton),
  reference_hash text,
  moved_at timestamptz,
  return_until timestamptz,
  approved_at timestamptz,
  check ((reference_hash is null and moved_at is null and return_until is null and approved_at is null)
     or (reference_hash is not null and reference_hash ~ '^[0-9a-f]{64}$' and moved_at is not null and return_until is not null
       and approved_at is not null and return_until >= moved_at + interval '336 hours' and approved_at >= return_until))
);
insert into flowme_private.tu_legacy_close_control_v1(singleton) values(true);
alter table flowme_private.tu_legacy_close_control_v1 enable row level security;
alter table flowme_private.tu_legacy_close_control_v1 force row level security;
revoke all on table flowme_private.tu_legacy_close_control_v1 from public,anon,authenticated,service_role;

create function flowme_private.approve_tu_legacy_close_v1(reference_owner uuid, reference_migration text, expected_until timestamptz)
returns void language plpgsql volatile security invoker set search_path='' set row_security=off set lock_timeout='2s'
as $approve$
declare head flowme_private.tu_accounts_v1%rowtype;frame flowme_private.tu_migrations_v1%rowtype;
  control flowme_private.tu_legacy_close_control_v1%rowtype;fingerprint text;approved timestamptz;
begin
  if reference_owner is null or nullif(reference_migration,'') is null or not coalesce(isfinite(expected_until),false) then raise exception 'pin-required';end if;
  -- After in-flight moves finish, read the current windows and prevent new moves until approval commits.
  if current_setting('transaction_isolation')<>'read committed' then raise exception 'read-committed-required';end if;
  lock table flowme_private.tu_accounts_v1 in exclusive mode;
  select * into strict control from flowme_private.tu_legacy_close_control_v1 where singleton for update;
  fingerprint:=flowme_private.tu_migration_hash_v1(reference_owner::text||E'\n'||reference_migration||E'\n'||extract(epoch from expected_until)::text);
  if control.approved_at is not null then
    if control.reference_hash=fingerprint and control.return_until=expected_until then return;end if;
    raise exception 'already-pinned';
  end if;
  select * into strict head from flowme_private.tu_accounts_v1 where owner_id=reference_owner for share;
  select * into strict frame from flowme_private.tu_migrations_v1 where owner_id=reference_owner and id=reference_migration for share;
  approved:=clock_timestamp();
  if head.state is distinct from 'moved' or head.migration_id is distinct from reference_migration or frame.status is distinct from 'committed'
    or frame.returned_at is not null or head.moved_at is distinct from frame.committed_at or not coalesce(isfinite(head.moved_at),false)
    or head.return_until is distinct from expected_until or expected_until < head.moved_at+interval '336 hours' or approved < expected_until then
    raise exception using errcode='TU004',message='reference-return-window-not-complete';
  end if;
  if exists(select 1 from flowme_private.tu_accounts_v1 a where a.state='moved' and a.return_until>approved) then
    raise exception using errcode='TU004',message='another-return-window-open';
  end if;
  update flowme_private.tu_legacy_close_control_v1 set reference_hash=fingerprint,moved_at=head.moved_at,
    return_until=head.return_until,approved_at=approved where singleton;
  if public.flowme_tu_legacy_closed_v1() is not true then raise exception 'installed-guard-not-active';end if;
end;
$approve$;
revoke all on function flowme_private.approve_tu_legacy_close_v1(uuid,text,timestamptz) from public,anon,authenticated,service_role;

-- This is the same global bit for every viewer. No identity, date or source is returned.
create function public.flowme_tu_legacy_closed_v1() returns boolean
language plpgsql stable security definer set search_path='' set row_security=off as $status$
declare result boolean;
begin
  select approved_at is not null and exists(select 1 from pg_catalog.pg_trigger t
    where t.tgrelid='public.flowme_alpha_accounts'::regclass and t.tgname='flowme_tu_legacy_close_v1'
      and t.tgfoid='flowme_private.tu_legacy_close_guard_v1()'::regprocedure and t.tgenabled in ('O','A') and not t.tgisinternal
      and t.tgtype=23 and t.tgqual is null and t.tgnargs=0 and cardinality(t.tgattr::smallint[])=2
      and (select count(*) from pg_catalog.pg_attribute a where a.attrelid=t.tgrelid and a.attnum=any(t.tgattr)
        and a.attname in ('account','owner_id') and not a.attisdropped)=2) into strict result
    from flowme_private.tu_legacy_close_control_v1 where singleton;
  return result;
end;
$status$;
revoke all on function public.flowme_tu_legacy_closed_v1() from public,anon,authenticated,service_role;
grant execute on function public.flowme_tu_legacy_closed_v1() to authenticated;

-- A writer holds the same control row through its transaction. Closing waits for
-- previous writes; subsequent direct RPCs and old tabs encounter the same gate.
-- Account deletion remains independent. A no-op update can still replay a receipt.
create function flowme_private.tu_legacy_close_guard_v1() returns trigger
language plpgsql volatile security definer set search_path='' set row_security=off as $guard$
declare closed boolean;
begin
  if tg_op='UPDATE' then
    if new.account is not distinct from old.account and new.owner_id is not distinct from old.owner_id then return new;end if;
  end if;
  select approved_at is not null into strict closed from flowme_private.tu_legacy_close_control_v1 where singleton for share;
  if closed then raise exception using errcode='TU004',message='legacy-writing-closed';end if;
  return new;
exception when insufficient_privilege or no_data_found then raise exception using errcode='TU005',message='legacy-close-unavailable';
end;
$guard$;
revoke all on function flowme_private.tu_legacy_close_guard_v1() from public,anon,authenticated,service_role;

-- A read never calls the existing "open" function, which can create an empty legacy account.
create function public.flowme_tu_legacy_original_v1() returns text
language plpgsql stable security definer set search_path='' set row_security=off as $original$
declare actor uuid:=auth.uid();body text;
begin
  if actor is null or flowme_private.live_session_v1() is not true then raise insufficient_privilege;end if;
  if public.flowme_tu_legacy_closed_v1() is not true then raise exception using errcode='TU004',message='not-closed';end if;
  select a.account::text into body from public.flowme_alpha_accounts a where a.owner_id=actor;
  return body;
end;
$original$;
revoke all on function public.flowme_tu_legacy_original_v1() from public,anon,authenticated,service_role;
grant execute on function public.flowme_tu_legacy_original_v1() to authenticated;

-- End 20261119164500_flowme_tu_legacy_close_v1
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
    ["tu_day_memos_v1","id day folder_id body sort_key origin ext groups delete_batch seq created_at updated_at deleted_at"],
    ["tu_migrations_v1","id status rules_version source_revision source_token request_hash preview_digest snapshot answers counts checks retained_repeat_days seq_at_commit discarded committed_at returned_at return_fence"],
    ["tu_migration_ledger_v1","migration_id doc_id line_index line_id raw kind dest dest_id dest_field note"],
    ["tu_review_items_v1","migration_id id source doc_id line_id line_index raw reason state resolution seq created_at resolved_at"],
    ["tu_flow_imports_v1","id folder_id flow_ref anchor_date items paused_at push_choice seq created_at updated_at"],
    ["tu_flows_v1","id source_folder_id current_version_id archived derived_from seq created_at updated_at"],
    ["tu_flow_versions_v1","id flow_id number status title summary anchor steps source author_label ext seq created_at published_at"]
  ]';
  -- 기록 종류 v3 (20261124140000): nullable columns a table may or may not have. A backup made before that migration has
  -- none of these keys and restores them as null; one made after it restores them wherever the columns exist (also after
  -- its rollback, which keeps the columns). The manifest above stays the columns every installation has.
  added constant jsonb:='{"tu_day_records_v1":["amount","started_at","done_kind"],"tu_occurrences_v1":["amount","started_at","done_kind"],"tu_repeats_v1":["goal"]}';
  flow_tables constant text[]:=array['tu_flows_v1','tu_flow_versions_v1'];
  wire_format text:=doc->>'format'; owner_ref text:=doc->>'ownerRef';
  has_heads boolean:=to_regclass('flowme_private.tu_flows_v1') is not null;
  has_versions boolean:=to_regclass('flowme_private.tu_flow_versions_v1') is not null;
  table_names text[]; spec jsonb; target text; fields text[]; actual_fields text[]; key_fields text[]; columns_sql text;
  rows_in jsonb; actual jsonb; populated boolean; inserted bigint; optional_fields text[]; present_fields text[];
  added_table text; plain_doc jsonb; plain_actual jsonb;
begin
  if actor is null or auth.uid() is distinct from actor then raise exception 'restore-owner-mismatch';end if;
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
    where wire_format='flowme-tu-backup/2' or (item->>0)<>all(flow_tables);
  if flowme_private.tu_keys_internal_v1(doc->'tables',table_names) is not true or flowme_private.tu_keys_internal_v1(doc->'counts',table_names) is not true
    then raise exception 'restore-table-set-mismatch';end if;

  -- Parents precede children. All rows of a self-referencing table enter in one statement.
  -- The current-version link is initially deferred by stage 6 and is checked below before returning.
  for spec in select item from jsonb_array_elements(manifest) with ordinality m(item,ord) order by ord loop
    target:=spec->>0;
    if target=any(flow_tables) and not has_heads then continue;end if;
    fields:=string_to_array(spec->>1,' ');
    select array_agg(a.attname::text) into actual_fields from pg_catalog.pg_attribute a
      where a.attrelid=to_regclass(format('flowme_private.%I',target)) and a.attnum>0 and not a.attisdropped;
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
    -- Added columns a row leaves out are restored as null (jsonb_populate_recordset), which is what they held before.
    select string_agg(format('%I',name),',' order by ord) into columns_sql from unnest(fields||present_fields) with ordinality c(name,ord);
    -- Only identifiers from the fixed manifest enter the statement. The backup supplies bound JSON values.
    execute format('insert into flowme_private.%1$I(owner_id,%2$s) select $1,%2$s from jsonb_populate_recordset(null::flowme_private.%1$I,$2)',
      target,columns_sql) using actor,replace(rows_in::text,owner_ref,actor::text)::jsonb;
    get diagnostics inserted=row_count;
    if inserted<>jsonb_array_length(rows_in) then raise exception 'restore-count-mismatch';end if;
  end loop;
  if has_heads then
    if exists(select 1 from flowme_private.tu_flows_v1 h where h.owner_id=actor and h.current_version_id is not null
      and not exists(select 1 from flowme_private.tu_flow_versions_v1 v where v.owner_id=h.owner_id and v.flow_id=h.id and v.id=h.current_version_id))
      then raise exception 'restore-current-version-missing';end if;
  end if;
  actual:=flowme_private.tu_backup_document_v1();
  if wire_format='flowme-tu-backup/1' and has_heads then
    if actual->>'format' is distinct from 'flowme-tu-backup/2' or actual#>'{tables,tu_flows_v1}' is distinct from '[]'::jsonb
      or actual#>'{tables,tu_flow_versions_v1}' is distinct from '[]'::jsonb then raise exception 'restore-schema-mismatch';end if;
    actual:=actual||jsonb_build_object('format',wire_format,'tables',(actual->'tables')-flow_tables,'counts',(actual->'counts')-flow_tables);
  end if;
  if (actual-'exportedAt') is distinct from (doc-'exportedAt') then
    -- After the 기록 종류 v3 rollback the backup function no longer writes the added columns (they stay in the tables,
    -- restored above but unread): then, and only then, the files are compared without them.
    plain_doc:=doc-'exportedAt'; plain_actual:=actual-'exportedAt';
    for added_table in select jsonb_object_keys(added) loop
      if exists(select 1 from jsonb_array_elements(coalesce(plain_actual->'tables'->added_table,'[]')) r(item),
          jsonb_array_elements_text(added->added_table) x where item ? x) then raise exception 'restore-round-trip-mismatch';end if;
      if jsonb_typeof(plain_doc->'tables'->added_table)='array' then
        plain_doc:=jsonb_set(plain_doc,array['tables',added_table],coalesce((select jsonb_agg(item-array(select jsonb_array_elements_text(added->added_table)) order by ord)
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

-- Fixture helpers for the combined rehearsal. The caller creates the temp tables and limits the whole file to one transaction.
create function pg_temp.check_legacy_guard(actor uuid) returns void language plpgsql security invoker set search_path=''
as $guard_case$
begin
  if not exists(select 1 from pg_temp.tu_fixture_owners f where f.id=actor) then raise exception 'fixture owner required';end if;
  begin
    update public.flowme_alpha_accounts a set account=jsonb_set(a.account,'{revision}',to_jsonb((a.account->>'revision')::int+1))
      where a.owner_id=actor;
    raise exception 'guard did not block synthetic moved owner';
  exception when sqlstate 'TU004' then
    if sqlerrm<>'legacy-write-blocked' then raise;end if;
  end;
end;
$guard_case$;

create function pg_temp.check_backup_restore(actor uuid) returns void language plpgsql security invoker set search_path=''
as $roundtrip$
declare before_doc jsonb; emptied jsonb; after_doc jsonb;
begin
  if auth.uid() is distinct from actor or not exists(select 1 from pg_temp.tu_fixture_owners f where f.id=actor) then
    raise exception 'fixture owner required';
  end if;
  set local role authenticated;
  before_doc:=public.flowme_tu_backup_v1();
  reset role;
  if before_doc->>'ok' is distinct from 'true' or before_doc->>'subject' is distinct from actor::text or
    before_doc#>>'{value,counts,tu_accounts_v1}' is distinct from '1' then raise exception 'backup fixture unavailable';end if;
  delete from flowme_private.tu_accounts_v1 a where a.owner_id=actor;
  if not found then raise exception 'fixture account did not exist';end if;
  emptied:=flowme_private.tu_backup_document_v1();
  if exists(select 1 from jsonb_each_text(emptied->'counts') c where c.value<>'0') then raise exception 'fixture deletion incomplete';end if;
  perform pg_temp.restore_tu_backup(actor,before_doc->'value');
  set local role authenticated;
  after_doc:=public.flowme_tu_backup_v1();
  reset role;
  if after_doc->>'subject' is distinct from actor::text or after_doc->>'ok' is distinct from 'true' or
    after_doc#>'{value,tables}' is distinct from before_doc#>'{value,tables}' or
    after_doc#>'{value,counts}' is distinct from before_doc#>'{value,counts}' then raise exception 'restore content mismatch';end if;
end;
$roundtrip$;

-- Only used if the installing role cannot isolate the two original singleton relations.
-- Read RPCs still use authenticated. Only the signing boundary is skipped for writes.
create function pg_temp.unsigned_migration_write(input jsonb,raw_text text) returns jsonb language plpgsql security invoker set search_path=''
as $internal$
declare actor uuid:=auth.uid(); original jsonb; result jsonb;
begin
  if actor is null or not exists(select 1 from pg_temp.tu_fixture_owners f where f.id=actor) or
     flowme_private.live_session_v1() is not true then raise exception 'fixture owner required';end if;
  if input->>'kind'='commit' then
    select a.account into strict original from public.flowme_alpha_accounts a where a.owner_id=actor for update;
    result:=flowme_private.tu_migration_install_v1(input,original,flowme_private.tu_migration_hash_v1(raw_text),'[]'::jsonb);
  elsif input->>'kind' in ('review','device','return') then
    result:=flowme_private.tu_migration_act_v1(input);
  else raise exception 'unknown unsigned fixture operation';
  end if;
  return jsonb_build_object('ok',true,'value',result);
exception when sqlstate 'TU004' then return jsonb_build_object('ok',false,'reason',sqlerrm);
  when data_exception or integrity_constraint_violation then
    return jsonb_build_object('ok',false,'reason',case when input->>'kind'='commit' then 'migration-check' else 'review-changed' end);
end;
$internal$;

create function pg_temp.check_unsigned_editions(actor uuid) returns void language plpgsql security invoker set search_path=''
as $edition$
declare f text:='flow-'||gen_random_uuid();first_id text:='fver-'||gen_random_uuid();second_id text:='fver-'||gen_random_uuid();
begin
  if auth.uid() is distinct from actor or not exists(select 1 from pg_temp.tu_fixture_owners r where r.id=actor) then raise exception 'fixture owner required';end if;
  insert into flowme_private.tu_flows_v1(owner_id,id,source_folder_id,seq,created_at,updated_at) values(actor,f,'fixture',1,now(),now());
  insert into flowme_private.tu_flow_versions_v1(owner_id,flow_id,id,number,status,title,summary,anchor,steps,source,author_label,ext,seq,created_at,published_at)
    select actor,f,v.id,v.n,'published','fixture','','"first"','[]','{"kind":"mine","label":"","url":""}','','{}',v.n+1,now(),now()
    from (values(first_id,1),(second_id,2)) v(id,n);
  update flowme_private.tu_flows_v1 h set current_version_id=first_id,seq=4 where h.owner_id=actor and h.id=f;
  if public.flowme_tu_flow_public_v1(f,first_id)->>'versionId' is distinct from first_id then raise exception 'first edition unavailable';end if;
  update flowme_private.tu_flows_v1 h set current_version_id=second_id,seq=5 where h.owner_id=actor and h.id=f;
  update flowme_private.tu_accounts_v1 a set seq=5 where a.owner_id=actor;
  if public.flowme_tu_flow_public_v1(f,first_id) is not null or
    public.flowme_tu_flow_public_v1(f,null)->>'versionId' is distinct from second_id then raise exception 'stale edition visible';end if;
end;
$edition$;


-- This fixture has strings, booleans and small integers. Match the application's compact JSON and sorted object keys.
create function pg_temp.stage4_fixture_text(item jsonb) returns text language plpgsql immutable security invoker set search_path=''
as $text$
begin
  case jsonb_typeof(item)
    when 'object' then return '{'||coalesce((select string_agg(to_jsonb(k)::text||':'||pg_temp.stage4_fixture_text(v),',' order by k collate pg_catalog."C") from jsonb_each(item) e(k,v)),'')||'}';
    when 'array' then return '['||coalesce((select string_agg(pg_temp.stage4_fixture_text(v),',' order by pos) from jsonb_array_elements(item) with ordinality e(v,pos)),'')||']';
    else return item::text;
  end case;
end;
$text$;

create function pg_temp.stage4_fixture_rpc(request_body jsonb, fixture_key bytea)
returns jsonb language plpgsql volatile security invoker set search_path=''
as $rpc$
declare mode text:=request_body->>'kind';raw_text text:=pg_temp.stage4_fixture_text(request_body);domain_name text;ticket text;reply jsonb;
begin
  if mode in ('commit','review','return','device') and not (select active from pg_temp.tu_fixture_signing) then
    return pg_temp.unsigned_migration_write(request_body,raw_text);
  end if;
  domain_name:=case mode when 'commit' then 'commit' else 'action' end;
  ticket:=encode(extensions.hmac(convert_to(auth.uid()::text||E'\nflowme-tu-migrate-'||domain_name||E'/1\n'||raw_text,'UTF8'),fixture_key,'sha256'),'hex');
  set local role authenticated;
  case
    when mode='commit' then reply:=public.flowme_tu_migrate_commit_v1(raw_text,ticket);
    when mode in ('review','return','device') then reply:=public.flowme_tu_migrate_action_v1(raw_text,ticket);
    when mode='pull' then reply:=public.flowme_tu_pull_v1(0,500);
    else reply:=public.flowme_tu_migrate_read_v1(mode);
  end case;
  reset role;
  return reply;
exception when others then reset role;raise;
end;
$rpc$;

create function pg_temp.run_migration_fixture() returns void language plpgsql security invoker as $full$
declare fixture jsonb:=$fixture_json${"space":{"text":{"version":11,"documents":[{"id":"dry-a","title":"같은 합성 문서","folder":"미분류","folderId":"folder-unfiled","lines":[{"id":"dry-a-0","text":"[2099-11-18]"},{"id":"dry-a-1","text":"날짜 메모"},{"id":"dry-a-2","text":"- /시험 폴더"},{"id":"dry-a-3","text":"  - [ ] 부모 작업"},{"id":"dry-a-4","text":"    - 메모: 두 칸  유지"},{"id":"dry-a-5","text":"    - [x] 딸린 작업"},{"id":"dry-a-6","text":"- [x] 별도로 끝낸 일"},{"id":"dry-a-7","text":"[미정]"},{"id":"dry-a-8","text":"- [ ] 날짜 없는 일"}]},{"id":"dry-b","title":"같은 합성 문서","folder":"미분류","folderId":"folder-unfiled","lines":[{"id":"dry-b-0","text":"[2099-11-18]"},{"id":"dry-b-1","text":"날짜 메모"},{"id":"dry-b-2","text":"- /시험 폴더"},{"id":"dry-b-3","text":"  - [ ] 부모 작업"},{"id":"dry-b-4","text":"    - 메모: 두 칸  유지"},{"id":"dry-b-5","text":"    - [x] 딸린 작업"},{"id":"dry-b-6","text":"- [x] 별도로 끝낸 일"},{"id":"dry-b-7","text":"[미정]"},{"id":"dry-b-8","text":"- [ ] 날짜 없는 일"}]}],"flows":[],"folders":[{"id":"folder-unfiled","title":"미분류","parentId":null},{"id":"fixture-folder","title":"시험 폴더","parentId":null},{"id":"target-folder","title":"다른 시험 폴더","parentId":null}],"bindings":[],"taskScopes":{"dry-a-3":"folder-unfiled","dry-a-6":"target-folder","dry-a-8":"target-folder","dry-b-3":"folder-unfiled","dry-b-6":"folder-unfiled","dry-b-8":"folder-unfiled"},"itemScopes":{"dry-a-3":"folder-unfiled","dry-a-5":"folder-unfiled","dry-a-6":"target-folder","dry-a-8":"target-folder","dry-b-3":"folder-unfiled","dry-b-5":"folder-unfiled","dry-b-6":"folder-unfiled","dry-b-8":"folder-unfiled"},"progressRecords":[{"taskId":"dry-a-3","date":"2099-11-17","percent":35}]},"archivedDocumentIds":[],"copies":[],"savedBindings":[],"draftRevisions":[],"participationDrafts":[],"publicationDrafts":[],"publications":[],"position":{"documentId":null,"lineId":null,"start":0,"end":0,"scrollTop":0},"timelineOrders":{},"legacySnapshot":null,"legacyQuickItemLines":{},"legacyTimelinePolicies":{},"retentionDocuments":{},"creatorDraftImports":[]},"answers":{"documents":[{"pair":["dry-a","dry-b"],"keep":"dry-a"}],"pendingFolders":"match"},"deviceLines":[{"doc_id":"dry-a","line_index":3,"raw":"기기에서만 써 둔 날짜 글"},{"doc_id":"dry-a","line_index":3,"raw":"기기에서만 써 둔 폴더 글"}],"plan":{"rulesVersion":1,"ledger":[{"doc_id":"dry-a","line_index":0,"line_id":"dry-a-0","raw":"[2099-11-18]","kind":"date-header","dest":"none","dest_id":null},{"doc_id":"dry-a","line_index":1,"line_id":"dry-a-1","raw":"날짜 메모","kind":"day-memo","dest":"day-memo","dest_id":"mig-memo-26d1de91658a79b6d6d267cc5b928d0ededa80b7e36c54e6199e1a2f4d094019"},{"doc_id":"dry-a","line_index":2,"line_id":"dry-a-2","raw":"- /시험 폴더","kind":"folder-name-line","dest":"folder","dest_id":"fixture-folder"},{"doc_id":"dry-a","line_index":3,"line_id":"dry-a-3","raw":"  - [ ] 부모 작업","kind":"task","dest":"task","dest_id":"dry-a-3","note":"matched-folder-name"},{"doc_id":"dry-a","line_index":4,"line_id":"dry-a-4","raw":"    - 메모: 두 칸  유지","kind":"task-memo","dest":"task-memo","dest_id":"dry-a-3","dest_field":"memo"},{"doc_id":"dry-a","line_index":5,"line_id":"dry-a-5","raw":"    - [x] 딸린 작업","kind":"subtask","dest":"subtask","dest_id":"dry-a-5","note":"matched-folder-name"},{"doc_id":"dry-a","line_index":6,"line_id":"dry-a-6","raw":"- [x] 별도로 끝낸 일","kind":"task","dest":"task","dest_id":"dry-a-6"},{"doc_id":"dry-a","line_index":7,"line_id":"dry-a-7","raw":"[미정]","kind":"date-header","dest":"none","dest_id":null},{"doc_id":"dry-a","line_index":8,"line_id":"dry-a-8","raw":"- [ ] 날짜 없는 일","kind":"task","dest":"task","dest_id":"dry-a-8"},{"doc_id":"dry-b","line_index":0,"line_id":"dry-b-0","raw":"[2099-11-18]","kind":"duplicate-document","dest":"none","dest_id":null,"note":"dry-a"},{"doc_id":"dry-b","line_index":1,"line_id":"dry-b-1","raw":"날짜 메모","kind":"duplicate-document","dest":"none","dest_id":null,"note":"dry-a"},{"doc_id":"dry-b","line_index":2,"line_id":"dry-b-2","raw":"- /시험 폴더","kind":"duplicate-document","dest":"none","dest_id":null,"note":"dry-a"},{"doc_id":"dry-b","line_index":3,"line_id":"dry-b-3","raw":"  - [ ] 부모 작업","kind":"duplicate-document","dest":"none","dest_id":null,"note":"dry-a"},{"doc_id":"dry-b","line_index":4,"line_id":"dry-b-4","raw":"    - 메모: 두 칸  유지","kind":"duplicate-document","dest":"none","dest_id":null,"note":"dry-a"},{"doc_id":"dry-b","line_index":5,"line_id":"dry-b-5","raw":"    - [x] 딸린 작업","kind":"duplicate-document","dest":"none","dest_id":null,"note":"dry-a"},{"doc_id":"dry-b","line_index":6,"line_id":"dry-b-6","raw":"- [x] 별도로 끝낸 일","kind":"duplicate-document","dest":"none","dest_id":null,"note":"dry-a"},{"doc_id":"dry-b","line_index":7,"line_id":"dry-b-7","raw":"[미정]","kind":"duplicate-document","dest":"none","dest_id":null,"note":"dry-a"},{"doc_id":"dry-b","line_index":8,"line_id":"dry-b-8","raw":"- [ ] 날짜 없는 일","kind":"duplicate-document","dest":"none","dest_id":null,"note":"dry-a"}],"tasks":[{"id":"dry-a-3","parent_id":null,"folder_id":"fixture-folder","title":"부모 작업","memo":"두 칸  유지","status":"open","percent":35,"done_on":null,"do_unit":"day","do_date":"2099-11-18","do_time":null,"due_date":null,"wait_since":null,"sort_key":"000000","first_date":null,"postpone_count":0,"origin":{"legacy":{"doc_id":"dry-a","line_index":3}}},{"id":"dry-a-5","parent_id":"dry-a-3","folder_id":"fixture-folder","title":"딸린 작업","memo":null,"status":"done","percent":100,"done_on":null,"do_unit":"day","do_date":"2099-11-18","do_time":null,"due_date":null,"wait_since":null,"sort_key":"000001","first_date":null,"postpone_count":0,"origin":{"legacy":{"doc_id":"dry-a","line_index":5}}},{"id":"dry-a-6","parent_id":null,"folder_id":"target-folder","title":"별도로 끝낸 일","memo":null,"status":"done","percent":100,"done_on":null,"do_unit":"day","do_date":"2099-11-18","do_time":null,"due_date":null,"wait_since":null,"sort_key":"000000","first_date":null,"postpone_count":0,"origin":{"legacy":{"doc_id":"dry-a","line_index":6}}},{"id":"dry-a-8","parent_id":null,"folder_id":"target-folder","title":"날짜 없는 일","memo":null,"status":"open","percent":0,"done_on":null,"do_unit":"none","do_date":null,"do_time":null,"due_date":null,"wait_since":null,"sort_key":"000000","first_date":null,"postpone_count":0,"origin":{"legacy":{"doc_id":"dry-a","line_index":8}}}],"folders":[{"id":"fixture-folder","title":"시험 폴더","parent_id":null,"sort_key":"000000","color":null,"icon":null},{"id":"target-folder","title":"다른 시험 폴더","parent_id":null,"sort_key":"000001","color":null,"icon":null}],"dayRecords":[{"task_id":"dry-a-3","day":"2099-11-17","percent":35,"source":"migration","memo":null,"do_time":null,"done_subtask_ids":null}],"dayMemos":[{"id":"mig-memo-26d1de91658a79b6d6d267cc5b928d0ededa80b7e36c54e6199e1a2f4d094019","day":"2099-11-18","folder_id":null,"text":"날짜 메모"}],"reviews":[{"doc_id":"dry-a","line_index":6,"line_id":"dry-a-6","raw":"- [x] 별도로 끝낸 일","id":"mig-review-c0603e029d3d8941f80503ea3724e3e91940ae475d3a14d414c97f1118a69125","reason":"scope-mismatch"},{"doc_id":"dry-a","line_index":8,"line_id":"dry-a-8","raw":"- [ ] 날짜 없는 일","id":"mig-review-68f61412f9b041c841e52fe30369fd31e6b1e10a6d7aac599c205676470365ad","reason":"scope-mismatch"}],"repeats":[],"imports":[],"excludedProgress":[],"retainedRepeatDays":[],"folderMerges":[],"needsTables":["migration-ledger","review-items","day-memos"],"blockers":[],"counts":{"lines":18,"tasks":4,"subtasks":1,"done":2,"folders":2,"dayRecords":1,"dayMemos":1,"review":2}},"checks":{"lines":true,"tasks":true,"completion":true,"progress":true,"fields":true,"repeatsAndImports":true,"characters":true,"roundTrip":true,"deterministic":true},"rows":{"tasks":[{"id":"dry-a-3","parent_id":null,"folder_id":"fixture-folder","title":"부모 작업","memo":"두 칸  유지","status":"open","percent":35,"done_on":null,"do_unit":"day","do_date":"2099-11-18","do_time":null,"due_date":null,"wait_since":null,"sort_key":"000000","first_date":null,"postpone_count":0,"origin":{"legacy":{"doc_id":"dry-a","line_index":3}},"deleted_at":null,"groups":{},"delete_batch":null,"ext":{},"own_values":{},"moved_by_hand":false,"notify_off":false,"repeat_from":null},{"id":"dry-a-5","parent_id":"dry-a-3","folder_id":"fixture-folder","title":"딸린 작업","memo":null,"status":"done","percent":100,"done_on":null,"do_unit":"day","do_date":"2099-11-18","do_time":null,"due_date":null,"wait_since":null,"sort_key":"000001","first_date":null,"postpone_count":0,"origin":{"legacy":{"doc_id":"dry-a","line_index":5}},"deleted_at":null,"groups":{},"delete_batch":null,"ext":{},"own_values":{},"moved_by_hand":false,"notify_off":false,"repeat_from":null},{"id":"dry-a-6","parent_id":null,"folder_id":"target-folder","title":"별도로 끝낸 일","memo":null,"status":"done","percent":100,"done_on":null,"do_unit":"day","do_date":"2099-11-18","do_time":null,"due_date":null,"wait_since":null,"sort_key":"000000","first_date":null,"postpone_count":0,"origin":{"legacy":{"doc_id":"dry-a","line_index":6}},"deleted_at":null,"groups":{},"delete_batch":null,"ext":{},"own_values":{},"moved_by_hand":false,"notify_off":false,"repeat_from":null},{"id":"dry-a-8","parent_id":null,"folder_id":"target-folder","title":"날짜 없는 일","memo":null,"status":"open","percent":0,"done_on":null,"do_unit":"none","do_date":null,"do_time":null,"due_date":null,"wait_since":null,"sort_key":"000000","first_date":null,"postpone_count":0,"origin":{"legacy":{"doc_id":"dry-a","line_index":8}},"deleted_at":null,"groups":{},"delete_batch":null,"ext":{},"own_values":{},"moved_by_hand":false,"notify_off":false,"repeat_from":null}],"folders":[{"id":"fixture-folder","title":"시험 폴더","parent_id":null,"sort_key":"000000","color":null,"icon":null,"deleted_at":null,"groups":{},"delete_batch":null,"ext":{},"end_date":null,"pinned":false,"closed_on":null,"source":null},{"id":"target-folder","title":"다른 시험 폴더","parent_id":null,"sort_key":"000001","color":null,"icon":null,"deleted_at":null,"groups":{},"delete_batch":null,"ext":{},"end_date":null,"pinned":false,"closed_on":null,"source":null}],"dayRecords":[{"task_id":"dry-a-3","day":"2099-11-17","percent":35,"source":"migration","memo":null,"do_time":null,"done_subtask_ids":null,"deleted_at":null,"moved_to":null,"moved_unit":null,"late_days":null,"at_ms":null,"device_id":null,"ext":{}}],"repeats":[],"occurrences":[],"dayMemos":[{"deleted_at":null,"groups":{},"delete_batch":null,"ext":{},"id":"mig-memo-26d1de91658a79b6d6d267cc5b928d0ededa80b7e36c54e6199e1a2f4d094019","origin":null,"day":"2099-11-18","body":"날짜 메모","folder_id":null,"sort_key":"00000000"}]}}$fixture_json$::jsonb;
  actor uuid:=gen_random_uuid();session_key uuid:=gen_random_uuid();migration_key text:=gen_random_uuid()::text;
  ephemeral_key bytea:=(select synthetic_key from pg_temp.tu_fixture_signing);today_day date:=(now() at time zone 'Asia/Seoul')::date;
  original jsonb;src jsonb;payload jsonb;preview_input jsonb;commit_ack jsonb;reply jsonb;page jsonb;frozen jsonb;
  before_task jsonb;after_task jsonb;first_review text;second_review text;review_cmd jsonb;file_before jsonb;file_after jsonb;
begin
  -- Only the new synthetic key reaches these fixture calls.
  insert into auth.users(id) values(actor);
  insert into pg_temp.tu_fixture_owners values(actor);
  insert into auth.sessions(id,user_id) values(session_key,actor);
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','is_anonymous',false,'session_id',session_key,
    'exp',floor(extract(epoch from now()))::bigint+3600)::text,true);
  fixture:=replace(replace(fixture::text,'2099-11-17',(today_day-1)::text),'2099-11-18',today_day::text)::jsonb;
  original:=flowme_private.empty_account_v1(actor)||jsonb_build_object('revision',7,'space',fixture->'space');
  insert into public.flowme_alpha_accounts(owner_id,account) values(actor,original);
  src:=pg_temp.stage4_fixture_rpc('{"kind":"source"}',ephemeral_key);
  if src->'ok' is distinct from 'true'::jsonb or src#>'{value,account,space}' is distinct from fixture->'space' then raise exception 'public source mismatch';end if;
  insert into pg_temp.tu_fixture_checks values('legacy_source');
  preview_input:=jsonb_build_object('rules',1,'revision',7,'sourceToken',src#>'{value,sourceToken}','answers',fixture->'answers',
    'deviceLines',fixture->'deviceLines','plan',fixture->'plan');
  payload:=(fixture-array['space'])||jsonb_build_object('kind','commit','id',migration_key,'rulesVersion',1,'expectedRevision',7,
    'sourceToken',src#>'{value,sourceToken}','previewDigest',flowme_private.tu_migration_hash_v1(pg_temp.stage4_fixture_text(preview_input)));
  reply:=pg_temp.stage4_fixture_rpc(jsonb_set(payload,'{expectedRevision}','8'),ephemeral_key);
  if reply->>'reason' is distinct from 'source-changed' then raise exception 'stale source passed outer commit';end if;
  reply:=pg_temp.stage4_fixture_rpc(jsonb_set(payload,'{rows,tasks,0,status}','"invalid-status"'),ephemeral_key);
  if reply->>'reason' is distinct from 'migration-check' or exists(select 1 from flowme_private.tu_tasks_v1 t where t.owner_id=actor)
    then raise exception 'native row constraint or outer rollback failed';end if;
  commit_ack:=pg_temp.stage4_fixture_rpc(payload,ephemeral_key);
  if commit_ack#>>'{value,state}' is distinct from 'moved' or commit_ack#>'{value,counts}' is distinct from fixture#>'{plan,counts}'
    or commit_ack is distinct from pg_temp.stage4_fixture_rpc(payload,ephemeral_key) then raise exception 'commit receipt or replay mismatch';end if;
  insert into pg_temp.tu_fixture_checks values('preview_answers_migration_replay');
  page:=pg_temp.stage4_fixture_rpc('{"kind":"pull"}',ephemeral_key);
  if page->'ok' is distinct from 'true'::jsonb or jsonb_array_length(page#>'{value,rows,tasks}') is distinct from 4
    or not exists(select 1 from jsonb_array_elements(page#>'{value,rows,tasks}') t(r) where t.r->>'id'='dry-a-3' and t.r->>'do_date'=today_day::text
      and t.r->>'folder_id'='fixture-folder' and t.r->>'memo'='두 칸  유지')
    or not exists(select 1 from jsonb_array_elements(page#>'{value,rows,tasks}') t(r) where t.r->>'id'='dry-a-5' and t.r->>'parent_id'='dry-a-3' and t.r->>'status'='done')
    or not exists(select 1 from jsonb_array_elements(page#>'{value,rows,tasks}') t(r) where t.r->>'id'='dry-a-8' and t.r->>'do_date' is null)
    or jsonb_array_length(page#>'{value,rows,dayRecords}') is distinct from 1 or jsonb_array_length(page#>'{value,rows,dayMemos}') is distinct from 1 then raise exception 'today, child, undated item or materialized record mismatch';end if;
  insert into pg_temp.tu_fixture_checks values('today_read');
  perform pg_temp.check_legacy_guard(actor);
  insert into pg_temp.tu_fixture_checks values('guard_tu004');
  select t.r into strict before_task from jsonb_array_elements(page#>'{value,rows,tasks}') t(r) where t.r->>'id'='dry-a-3';
  frozen:=pg_temp.stage4_fixture_rpc('{"kind":"archive"}',ephemeral_key);
  if jsonb_array_length(frozen#>'{value,documents}') is distinct from 2 or jsonb_array_length(frozen#>'{value,ledger}') is distinct from 18 then raise exception 'original or ledger missing';end if;
  select r.entry->>'id' into strict first_review from jsonb_array_elements(frozen#>'{value,reviews}') r(entry) where r.entry->>'raw'='기기에서만 써 둔 날짜 글';
  select r.entry->>'id' into strict second_review from jsonb_array_elements(frozen#>'{value,reviews}') r(entry) where r.entry->>'raw'='기기에서만 써 둔 폴더 글';
  file_before:=pg_temp.stage4_fixture_rpc('{"kind":"changes"}',ephemeral_key);
  review_cmd:=jsonb_build_object('kind','review','id',migration_key,'reviewId',first_review,'decision',jsonb_build_object('kind','keep'));
  reply:=pg_temp.stage4_fixture_rpc(review_cmd||'{"decision":{"kind":"memo"}}'::jsonb,ephemeral_key);
  if reply is distinct from '{"ok":false,"reason":"invalid"}'::jsonb
    or file_before is distinct from pg_temp.stage4_fixture_rpc('{"kind":"changes"}',ephemeral_key) then raise exception 'device memo changed a task or the review';end if;
  reply:=pg_temp.stage4_fixture_rpc(review_cmd,ephemeral_key);
  if reply->'ok' is distinct from 'true'::jsonb or reply is distinct from pg_temp.stage4_fixture_rpc(review_cmd,ephemeral_key) then raise exception 'keep replay failed';end if;
  review_cmd:=review_cmd||jsonb_build_object('decision',jsonb_build_object('kind','day','day',today_day+1));
  reply:=pg_temp.stage4_fixture_rpc(review_cmd,ephemeral_key);
  if reply->'ok' is distinct from 'true'::jsonb or reply is distinct from pg_temp.stage4_fixture_rpc(review_cmd,ephemeral_key) then raise exception 'new day decision or replay failed';end if;
  review_cmd:=review_cmd||jsonb_build_object('reviewId',second_review,'decision',jsonb_build_object('kind','folder','folderId','target-folder'));
  reply:=pg_temp.stage4_fixture_rpc(review_cmd,ephemeral_key);
  if reply->'ok' is distinct from 'true'::jsonb then raise exception 'folder decision failed';end if;
  page:=pg_temp.stage4_fixture_rpc('{"kind":"pull"}',ephemeral_key);
  select r.entry into strict after_task from jsonb_array_elements(page#>'{value,rows,tasks}') r(entry) where r.entry->>'id'='dry-a-3';
  if after_task is distinct from before_task or
    (select count(*) from jsonb_array_elements(page#>'{value,rows,dayMemos}') r(entry) where r.entry->>'body'='기기에서만 써 둔 날짜 글' and r.entry->>'day'=(today_day+1)::text)<>1 or
    (select count(*) from jsonb_array_elements(page#>'{value,rows,dayMemos}') r(entry) where r.entry->>'body'='기기에서만 써 둔 폴더 글' and r.entry->>'folder_id'='target-folder')<>1 then raise exception 'device source or independent task was changed';end if;
  insert into pg_temp.tu_fixture_checks values('device_note_decisions');
  -- Signed migration reviews, unlike device copies, may place the exact ledger-owned task.
  select r.entry->>'id' into strict first_review from jsonb_array_elements(frozen#>'{value,reviews}') r(entry)
    where r.entry->>'source'='migration' and r.entry->>'line_id'='dry-a-6';
  select r.entry->>'id' into strict second_review from jsonb_array_elements(frozen#>'{value,reviews}') r(entry)
    where r.entry->>'source'='migration' and r.entry->>'line_id'='dry-a-8';
  reply:=pg_temp.stage4_fixture_rpc(review_cmd||jsonb_build_object('reviewId',first_review,'decision',jsonb_build_object('kind','day','day',today_day+2)),ephemeral_key);
  if reply->'ok' is distinct from 'true'::jsonb then raise exception 'migration day failed';end if;
  reply:=pg_temp.stage4_fixture_rpc(review_cmd||jsonb_build_object('reviewId',second_review,'decision',jsonb_build_object('kind','folder','folderId','fixture-folder')),ephemeral_key);
  if reply->'ok' is distinct from 'true'::jsonb or not exists(select 1 from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id='dry-a-6' and t.do_date=today_day+2)
    or not exists(select 1 from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id='dry-a-8' and t.folder_id='fixture-folder')
    then raise exception 'legitimate ledger destinations were lost';end if;
  insert into pg_temp.tu_fixture_checks values('ledger_review');
  reply:=pg_temp.stage4_fixture_rpc(jsonb_build_object('kind','return','id',migration_key,'expectedCursor',file_before#>'{value,cursor}','exportDigest',file_before#>'{value,digest}'),ephemeral_key);
  if reply->>'reason' is distinct from 'export-changed' then raise exception 'stale export accepted';end if;
  perform pg_temp.check_backup_restore(actor);
  insert into pg_temp.tu_fixture_checks values('migration_backup_restore');
  file_after:=pg_temp.stage4_fixture_rpc('{"kind":"changes"}',ephemeral_key);
  reply:=pg_temp.stage4_fixture_rpc(jsonb_build_object('kind','return','id',migration_key,'expectedCursor',file_after#>'{value,cursor}','exportDigest',file_after#>'{value,digest}'),ephemeral_key);
  if reply#>>'{value,state}' is distinct from 'returned' or original is distinct from (select a.account from public.flowme_alpha_accounts a where a.owner_id=actor)
    then raise exception 'return did not preserve the original';end if;
  insert into pg_temp.tu_fixture_checks values('legacy_return');
  insert into pg_temp.tu_fixture_checks select case when active then 'signed_migration_rpc' else 'unsigned_migration_internal' end from pg_temp.tu_fixture_signing;
end;
$full$;

create function pg_temp.flow_test_call(input jsonb,ephemeral_key bytea) returns jsonb language plpgsql security invoker set search_path=''
as $rpc$ declare raw_text text:=input::text;reply jsonb;ticket text;
begin
 ticket:=encode(extensions.hmac(convert_to(auth.uid()::text||E'\nflowme-tu-flow/1\n'||raw_text,'UTF8'),ephemeral_key,'sha256'),'hex');
 set local role authenticated;
 reply:=public.flowme_tu_flow_publish_v1(raw_text,ticket);
 reset role;return reply;
exception when others then reset role;raise;
end;$rpc$;
create function pg_temp.run_flow_fixture() returns void language plpgsql security invoker as $fixture$
declare
 owner_a uuid:=gen_random_uuid();owner_b uuid:=gen_random_uuid();session_a uuid:=gen_random_uuid();
 ephemeral_key bytea:=(select synthetic_key from pg_temp.tu_fixture_signing);f text:='flow-'||gen_random_uuid();v text:='fver-'||gen_random_uuid();
 v2 text:='fver-'||gen_random_uuid();
 cmd jsonb;h jsonb;ver jsonb;data_rows jsonb;plan jsonb;read_result jsonb;stamp timestamptz:=now();blocked boolean:=false;
begin
 -- The stage 4 and stage 6 signing fixtures share the synthetic key.
 insert into auth.users(id) values(owner_a),(owner_b);
 insert into pg_temp.tu_fixture_owners values(owner_a),(owner_b);
 insert into auth.sessions(id,user_id) values(session_a,owner_a);
 perform set_config('request.jwt.claim.sub',owner_a::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_a,'role','authenticated','is_anonymous',false,'session_id',session_a,'exp',extract(epoch from now())::bigint+3600)::text,true);
 insert into flowme_private.tu_accounts_v1(owner_id,state,epoch,seq) values(owner_a,'moved',1,0),(owner_b,'moved',1,0);
 if not (select active from pg_temp.tu_fixture_signing) then
  perform pg_temp.check_unsigned_editions(owner_a);
  insert into pg_temp.tu_fixture_checks values('unsigned_edition_fixture');
 else
 h:=jsonb_build_object('id',f,'source_folder_id','synthetic-folder','archived',false,'seq',2,'created_at',stamp,'updated_at',stamp);
 ver:=jsonb_build_object('id',v,'flow_id',f,'number',1,'status','draft','title','published fixture','summary','','anchor','last','steps','[]'::jsonb,
   'source','{"kind":"mine","label":"","url":""}'::jsonb,'author_label','synthetic','ext','{"hidden":"private-owner-note"}'::jsonb,'seq',1,'created_at',stamp);
 data_rows:=jsonb_build_object('heads',jsonb_build_array(h),'versions',jsonb_build_array(ver),'folders','[]'::jsonb,'tasks','[]'::jsonb,'occurrences','[]'::jsonb,
   'repeats','[]'::jsonb,'imports','[]'::jsonb);
 plan:=jsonb_build_object('epoch',1,'from',0,'to',2,'rows',data_rows,'removedDrafts','[]'::jsonb,'outcome',jsonb_build_object('flowId',f,'versionId',v));
 cmd:=jsonb_build_object('requestId','draft','hash',repeat('1',64),'kind','draft.create','plan',plan);
 if pg_temp.flow_test_call(cmd-'requestId',ephemeral_key)->>'reason' is distinct from 'invalid'
   or pg_temp.flow_test_call(cmd-'kind',ephemeral_key)->>'reason' is distinct from 'invalid'
   or pg_temp.flow_test_call(cmd-'hash',ephemeral_key)->>'reason' is distinct from 'invalid'
   or pg_temp.flow_test_call(cmd#-'{plan,to}',ephemeral_key)->>'reason' is distinct from 'invalid'
   then raise exception 'incomplete signed command accepted';end if;
 if pg_temp.flow_test_call(cmd,ephemeral_key)->>'ok' is distinct from 'true' then raise exception 'draft rejected';end if;
 if pg_temp.flow_test_call(cmd,ephemeral_key)->>'replay' is distinct from 'true' then raise exception 'receipt lost';end if;
 if flowme_private.tu_flow_project_v1(f,null) is not null then raise exception 'draft published';end if;
 h:=h||jsonb_build_object('seq',4,'current_version_id',v);
 ver:=ver||jsonb_build_object('status','published','seq',3,'published_at',stamp);
 plan:=plan||jsonb_build_object('from',2,'to',4,'rows',data_rows||jsonb_build_object('heads',jsonb_build_array(h),'versions',jsonb_build_array(ver)));
 cmd:=cmd||jsonb_build_object('requestId','publish','kind','flow.publish','hash',repeat('2',64),'plan',plan);
 if pg_temp.flow_test_call(cmd,ephemeral_key)->>'ok' is distinct from 'true' then raise exception 'publish rejected';end if;
 read_result:=flowme_private.tu_flow_project_v1(f,v);
 if read_result->>'flowId' is distinct from f or read_result::text like '%private-owner-note%' then raise exception 'wrong public projection';end if;
 begin update flowme_private.tu_flow_versions_v1 fv set title='changed fixture' where fv.owner_id=owner_a and fv.id=v;
 exception when check_violation then blocked:=true;end;
 if not blocked then raise exception 'published version changed';end if;
 read_result:=flowme_private.tu_backup_document_v1();
 if read_result->>'format' is distinct from 'flowme-tu-backup/2' or (select count(*) from jsonb_each(read_result->'tables'))<>15
  or read_result#>>'{counts,tu_flow_versions_v1}' is distinct from '1' then raise exception 'backup row set';end if;
 -- Current-edition check: publish a second draft through the signed RPC, then call the public reader as its owner.
 ver:=ver||jsonb_build_object('id',v2,'number',2,'status','draft','title','second fixture','published_at',null,'seq',5);
 h:=h||jsonb_build_object('seq',6);
 plan:=plan||jsonb_build_object('from',4,'to',6,'rows',data_rows||jsonb_build_object('heads',jsonb_build_array(h),'versions',jsonb_build_array(ver)),
   'outcome',jsonb_build_object('flowId',f,'versionId',v2));
 cmd:=cmd||jsonb_build_object('requestId','draft2','kind','draft.create','hash',repeat('3',64),'plan',plan);
 if pg_temp.flow_test_call(cmd,ephemeral_key)->>'ok' is distinct from 'true' then raise exception 'second draft rejected';end if;
 h:=h||jsonb_build_object('seq',8,'current_version_id',v2);
 ver:=ver||jsonb_build_object('status','published','seq',7,'published_at',stamp);
 plan:=plan||jsonb_build_object('from',6,'to',8,'rows',data_rows||jsonb_build_object('heads',jsonb_build_array(h),'versions',jsonb_build_array(ver)));
 cmd:=cmd||jsonb_build_object('requestId','publish2','kind','flow.publish','hash',repeat('4',64),'plan',plan);
 if pg_temp.flow_test_call(cmd,ephemeral_key)->>'ok' is distinct from 'true' then raise exception 'second publish rejected';end if;
 if public.flowme_tu_flow_public_v1(f,v) is not null
   or public.flowme_tu_flow_public_v1(f,null)->>'versionId' is distinct from v2
   or public.flowme_tu_flow_public_v1(f,v2)->>'versionId' is distinct from v2 then raise exception 'public read crossed edition boundary';end if;
 -- End current-edition check.
 insert into pg_temp.tu_fixture_checks values('signed_publication_rpc');
 end if;
 insert into pg_temp.tu_fixture_checks values('current_public_edition');
 perform pg_temp.check_backup_restore(owner_a);
 insert into pg_temp.tu_fixture_checks values('flow_backup_restore');
 if exists(select 1 from flowme_private.tu_flows_v1 h2 where h2.owner_id=owner_b) then raise exception 'other owner changed';end if;
 if has_function_privilege('anon','public.flowme_tu_flow_public_v1(text,text)','execute') then raise exception 'separate public approval must be closed';end if;
  insert into pg_temp.tu_fixture_checks values('flow_owner_and_anon');
end;$fixture$;

-- Two top-level commands from the first hot lock attempt through release: this DO and ROLLBACK TO.
set local lock_timeout='500ms';
do $run_cases$
declare actual_route text;
begin
  if to_regclass('flowme_private.tu_rehearsal_original_key') is not null or to_regclass('flowme_private.tu_rehearsal_original_social') is not null then
    raise exception 'rehearsal relation name in use';
  end if;
  begin
    alter table flowme_private.alpha_command_signing_keys_v1 rename to tu_rehearsal_original_key;
    perform setval('pg_temp.tu_rehearsal_key_us', (extract(epoch from clock_timestamp())*1000000)::bigint);
    alter table flowme_private.alpha_social_state_v1 rename to tu_rehearsal_original_social;
    perform setval('pg_temp.tu_rehearsal_social_us', (extract(epoch from clock_timestamp())*1000000)::bigint);
    create table flowme_private.alpha_command_signing_keys_v1(id boolean primary key check(id),secret_key bytea not null);
    create table flowme_private.alpha_social_state_v1(id boolean primary key check(id),repository jsonb not null);
    revoke all on flowme_private.alpha_command_signing_keys_v1,flowme_private.alpha_social_state_v1 from public,anon,authenticated,service_role;
    insert into flowme_private.alpha_command_signing_keys_v1 select true,m.synthetic_key from pg_temp.tu_fixture_signing m;
    insert into flowme_private.alpha_social_state_v1 values(true,'{"flows":[],"versions":[]}');
    update pg_temp.tu_fixture_signing set active=true;
  exception when insufficient_privilege or lock_not_available then
    -- The failed subtransaction has already released any singleton lock it acquired.
    perform setval('pg_temp.tu_rehearsal_forced_release_us',(extract(epoch from clock_timestamp())*1000000)::bigint);
    update pg_temp.tu_fixture_signing set skip_reason=sqlstate;
  end;
create trigger flowme_tu_legacy_guard_v1 before update of account on public.flowme_alpha_accounts
  for each row execute function flowme_private.tu_legacy_guard_v1();
  perform setval('pg_temp.tu_rehearsal_guard_us',(extract(epoch from clock_timestamp())*1000000)::bigint);
  perform pg_temp.run_migration_fixture();
  perform pg_temp.run_flow_fixture();
  set constraints all immediate;
  select case when active then 'signed' else 'unsigned' end into strict actual_route from pg_temp.tu_fixture_signing;
  if exists(select 1 from pg_temp.tu_rehearsal_expected r left join pg_temp.tu_fixture_checks c using(path)
    where (r.route in ('all',actual_route)) is distinct from (c.path is not null)) then raise exception 'incomplete or inconsistent fixture results';end if;
  -- These codes are set only after every applicable, unique marker and all constraints have been checked.
  perform setval('pg_temp.tu_rehearsal_complete',(select case when active then 1 when skip_reason='55P03' then 2 when skip_reason='42501' then 3 end
    from pg_temp.tu_fixture_signing));
end;
$run_cases$;
rollback to savepoint before_install;
do $verify$
declare released_us bigint:=(extract(epoch from clock_timestamp())*1000000)::bigint;
  original record;after_savepoint record;route_code bigint;actual_route text;checks jsonb;result jsonb;
  singleton_end_us bigint;key_us bigint;social_us bigint;guard_us bigint;
begin
  select last_value into strict route_code from pg_temp.tu_rehearsal_complete where is_called;
  if route_code not in (1,2,3) then raise exception 'invalid rehearsal route';end if;
  actual_route:=case when route_code=1 then 'signed' else 'unsigned' end;
  select * into strict original from pg_temp.tu_rehearsal_before;
  select * into strict after_savepoint from pg_temp.tu_rehearsal_fingerprint;
  if after_savepoint.fingerprint is distinct from original.fingerprint or after_savepoint.objects is distinct from original.objects
    or (select count(*) from public.flowme_alpha_accounts) is distinct from original.accounts then raise exception 'same-transaction baseline mismatch';end if;
  if 'flowme_private.alpha_command_signing_keys_v1'::regclass::oid is distinct from original.key_oid or
    'flowme_private.alpha_social_state_v1'::regclass::oid is distinct from original.social_oid then raise exception 'singleton identity changed';end if;
  select jsonb_object_agg(path,case when route in ('all',actual_route) then 'passed' else 'skipped' end) into checks from pg_temp.tu_rehearsal_expected;
  select last_value into key_us from pg_temp.tu_rehearsal_key_us where is_called;
  select last_value into social_us from pg_temp.tu_rehearsal_social_us where is_called;
  select last_value into strict guard_us from pg_temp.tu_rehearsal_guard_us where is_called;
  select last_value into singleton_end_us from pg_temp.tu_rehearsal_forced_release_us where is_called;
  singleton_end_us:=coalesce(singleton_end_us,released_us);
  result:=jsonb_build_object('format','flowme-tu-rehearsal/2','signed_ran',actual_route='signed',
    'signing_skip_sqlstate',case route_code when 2 then '55P03' when 3 then '42501' end,'checks',checks,
    'same_transaction_check',jsonb_build_object('objects',original.objects,'fingerprint',original.fingerprint,'accounts',original.accounts),
    'post_run_check','new_session_required','approx_hold_ms',jsonb_build_object(
      'signing_key',(singleton_end_us-key_us)/1000.0,'social_state',(singleton_end_us-social_us)/1000.0,'legacy_guard',(released_us-guard_us)/1000.0));
  -- Only validated non-secret result fields cross the OUTER rollback in a session-local prepared statement.
  execute format('prepare flowme_tu_rehearsal_delivery_v2 as select pg_catalog.set_config(''flowme.tu_rehearsal_delivery_v2'',%L,true) is not null as loaded',result::text);
end;
$verify$;
ROLLBACK;
-- In one simple query the final commands share a NEW implicit transaction. The prepared statement is removed,
-- and the transaction-local result setting expires when the SELECT completes. Splitting commands cannot yield valid JSON.
execute flowme_tu_rehearsal_delivery_v2;
deallocate flowme_tu_rehearsal_delivery_v2;
select pg_catalog.current_setting('flowme.tu_rehearsal_delivery_v2')::jsonb as rehearsal_result;
