begin;
set local row_security=off;

-- Remove the old-table guard first. A live migration has durable source and review material.
do $guard$
begin
  if exists(select 1 from pg_catalog.pg_trigger t where t.tgname='flowme_tu_legacy_guard_v1' and t.tgrelid='public.flowme_alpha_accounts'::regclass)
    then raise exception 'Remove the stage 4 legacy guard first';end if;
  if exists(select 1 from flowme_private.tu_migrations_v1) or exists(select 1 from flowme_private.tu_flow_imports_v1)
    or exists(select 1 from flowme_private.tu_repeats_v1 r where r.rule ? 'interval')
    then raise exception 'Save and reconcile stage 4 material before rollback';end if;
end;
$guard$;

create or replace function flowme_private.tu_repeat_valid_stage3(r jsonb)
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

create or replace function flowme_private.tu_matches_stage3(r jsonb, target date)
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
drop function public.flowme_tu_migrate_read_v1(text);
drop function public.flowme_tu_migrate_commit_v1(text,text);
drop function public.flowme_tu_migrate_action_v1(text,text);
drop function flowme_private.tu_migration_interval_date_v1(jsonb,date);
drop function flowme_private.tu_migrate_action_v1(text,text);
drop function flowme_private.tu_migration_act_v1(jsonb);
drop function flowme_private.tu_migration_review_v1(text,text,jsonb,bigint,integer);
drop function flowme_private.tu_migrate_commit_v1(text,text);
drop function flowme_private.tu_migration_install_v1(jsonb,jsonb,text,jsonb);
drop function flowme_private.tu_migration_public_refs_v1(jsonb,text);
drop function flowme_private.tu_migration_check_v1(text,jsonb,jsonb);
drop function flowme_private.tu_migration_fill_v1(jsonb,jsonb,bigint);
drop function flowme_private.tu_migration_device_v1(text,jsonb,bigint);
drop function flowme_private.tu_migration_proof_v1(text,text,text);
drop function flowme_private.tu_migrate_read_v1(text);
drop function flowme_private.tu_migration_changes_v1(text);
drop function flowme_private.tu_migration_rows_v1(bigint);
drop function flowme_private.tu_migration_info_v1();
drop function flowme_private.tu_migration_hash_v1(text);
drop table flowme_private.tu_flow_imports_v1;
drop table flowme_private.tu_review_items_v1;
drop table flowme_private.tu_migration_ledger_v1;
drop table flowme_private.tu_migrations_v1;
commit;
