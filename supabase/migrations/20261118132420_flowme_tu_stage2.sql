-- Stage 2 extends only the private task-unit command functions. Apply separately after review.
begin;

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

commit;
