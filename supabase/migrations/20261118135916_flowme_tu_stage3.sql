-- Stage 3. Repeat templates, touched occurrences, day notes and account preferences.
begin;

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

commit;
