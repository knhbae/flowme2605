-- Stage 4: signed, owner-scoped migration of a frozen v11 source. Apply the legacy guard separately before enabling writes.
begin;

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

commit;
