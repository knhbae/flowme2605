-- Rollback of 20261204100000_flowme_tu_batch_v14: the six functions back to the bodies that migration replaced, each copied
-- byte for byte by script from the file that last defined it (md5 of prosrc, \r removed; `create function` read as
-- `create or replace function`): same signatures, attributes and ACL.
--   tu_own_values_valid_v1(jsonb,boolean)   2848a3bc176d977453907088bfb01584  20261202100000_flowme_tu_links_v1.sql
--   tu_repeat_valid_stage3(jsonb)           33a759672db97eeccfe93cbf3e0e1b02  20261202100000_flowme_tu_links_v1.sql
--   tu_flow_project_v1(text,text)           d6c7473e7f3094cf8a7912c119a5dc1c  20261124140000_flowme_tu_progress_v1.sql
--   tu_morning_rows_internal_v1(uuid,date)  56ed447d875f6b51010b10a1cd5c2119  20261123090000_flowme_tu_morning_push_v1.sql
--   tu_folder_stage2(jsonb,jsonb)           33660a00f6adc9b6d500b2243b741bde  20261118132420_flowme_tu_stage2.sql
--   tu_apply_v1(text,text)                  3c73a9c8bfc7db12531daed67a3c3793  20261118142210_flowme_tu_send_stop_v1.sql
-- The production backup of the same six definitions is flowme_backup_20261203.fn_defs (12/3); its md5 must equal these.
--
-- Rows (FLOWME_TU_DATES_WRITE). Stops with NEW_DATE_ROWS_EXIST and changes nothing while any row holds a key only the
-- new bodies accept: a task's own_values base, due_base, milestone, checks or section (repeats' own_values and occurrence
-- overrides are checked too, though the new bodies refuse the keys there), a repeat rule with months, from or calendar, or a
-- Flow version (draft or published) with ext anchors or sections, or a step with anchorKey, sectionKey, dueDate, when.unit
-- 'fixed' or a repeat rule with months, from, calendar or leap. Past such a row the narrower bodies would refuse the next
-- write that carries it (the send queue would stop on it), and the old tu_apply_v1 would let an 이정표 move land in part.
-- So it does not run while rows written under FLOWME_TU_DATES_WRITE=on exist: clear them through the app first, or decide
-- on the rows with the user. This file changes no rows.
-- Not a stop: folders with closed_on (폴더 보관). The column predates 20261204100000; the old tu_folder_stage2 only refuses
-- new writes of it (archive and reopen alike), and a build with V14_UI off lists such folders like any other. Their
-- count is raised as NOTICE CLOSED_FOLDERS.
-- Order: the app first goes back to a build that sends no v1.4 key (V14_UI and V14_FOLDER_ARCHIVE off, e.g. the 5c4125cc
-- off release), keeping FLOWME_TU_DATES_WRITE=on and FLOWME_TU_MIN_READ=3 while new-key rows exist (TECH-DESIGN §3);
-- once none is left, DATES_WRITE off, then this file. MIN_READ may stay 3.
-- The morning body alone can go back at any time (no row depends on it): its guard line and its block on their own.
-- Concurrency (as 20261202100000's rollback): every write that runs the validators locks its account row FOR UPDATE first,
-- so an EXCLUSIVE lock on tu_accounts_v1 waits for writes in flight (their rows are then counted) and holds new ones
-- until the narrower bodies are in. The row tables and tu_flow_versions_v1 are locked too, against any other writer.
-- Waits at most 15 s, then stops with lock_timeout and changes nothing; run it again.
-- After the swap the six md5 are read again in the same transaction; any other value (AFTER_MISMATCH) undoes all of it.
begin;
set local search_path=pg_catalog;
set local lock_timeout='15s';
lock table flowme_private.tu_accounts_v1 in exclusive mode;
lock table flowme_private.tu_tasks_v1, flowme_private.tu_repeats_v1, flowme_private.tu_occurrences_v1, flowme_private.tu_flow_versions_v1
  in share row exclusive mode;
do $guard$
declare got text; closed bigint;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_own_values_valid_v1(jsonb,boolean)');
  if got is distinct from 'e5c6427e71a1fd7fefe9cef3bcaba460' and got is distinct from '2848a3bc176d977453907088bfb01584' then
    raise exception 'BASE_CHANGED tu_own_values_valid_v1(jsonb,boolean) expected e5c6427e71a1fd7fefe9cef3bcaba460 or 2848a3bc176d977453907088bfb01584 got %',got;
  end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_repeat_valid_stage3(jsonb)');
  if got is distinct from '613a7628a6040ad51817590ca92294c0' and got is distinct from '33a759672db97eeccfe93cbf3e0e1b02' then
    raise exception 'BASE_CHANGED tu_repeat_valid_stage3(jsonb) expected 613a7628a6040ad51817590ca92294c0 or 33a759672db97eeccfe93cbf3e0e1b02 got %',got;
  end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_flow_project_v1(text,text)');
  if got is distinct from '78b13227389f9fe434bac38c03062872' and got is distinct from 'd6c7473e7f3094cf8a7912c119a5dc1c' then
    raise exception 'BASE_CHANGED tu_flow_project_v1(text,text) expected 78b13227389f9fe434bac38c03062872 or d6c7473e7f3094cf8a7912c119a5dc1c got %',got;
  end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_morning_rows_internal_v1(uuid,date)');
  -- 21445e5c…: 20261204110000 (own_values NULL fix) applied on top; this file puts the 20261123090000 body back either way.
  if got is distinct from '89b07f59c3fdc28af52d04d4b3409d66' and got is distinct from '21445e5c7b3ab430f443de525b897cc9'
     and got is distinct from '56ed447d875f6b51010b10a1cd5c2119' then
    raise exception 'BASE_CHANGED tu_morning_rows_internal_v1(uuid,date) expected 89b07f59c3fdc28af52d04d4b3409d66 or 21445e5c7b3ab430f443de525b897cc9 or 56ed447d875f6b51010b10a1cd5c2119 got %',got;
  end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_folder_stage2(jsonb,jsonb)');
  if got is distinct from '770ff3ae051ba949b918de76c6b4d37a' and got is distinct from '33660a00f6adc9b6d500b2243b741bde' then
    raise exception 'BASE_CHANGED tu_folder_stage2(jsonb,jsonb) expected 770ff3ae051ba949b918de76c6b4d37a or 33660a00f6adc9b6d500b2243b741bde got %',got;
  end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_apply_v1(text,text)');
  if got is distinct from 'cb2fe1b028064d343dfa982f2040fd77' and got is distinct from '3c73a9c8bfc7db12531daed67a3c3793' then
    raise exception 'BASE_CHANGED tu_apply_v1(text,text) expected cb2fe1b028064d343dfa982f2040fd77 or 3c73a9c8bfc7db12531daed67a3c3793 got %',got;
  end if;
  if exists(select from flowme_private.tu_tasks_v1 t where t.own_values ?| array['base','due_base','milestone','checks','section'])
     or exists(select from flowme_private.tu_repeats_v1 r where r.own_values ?| array['base','due_base','milestone','checks','section']
       or r.rule ?| array['months','from','calendar'])
     or exists(select from flowme_private.tu_occurrences_v1 o where o.ext->'own_values' ?| array['base','due_base','milestone','checks','section'])
     or exists(select from flowme_private.tu_flow_versions_v1 v where v.ext ?| array['anchors','sections']
       or exists(select from pg_catalog.jsonb_array_elements(v.steps) s where pg_catalog.jsonb_typeof(s.value)='object'
         and (s.value ?| array['anchorKey','sectionKey','dueDate'] or s.value#>>'{when,unit}'='fixed'
           or s.value#>'{repeat,rule}' ?| array['months','from','calendar','leap']))) then
    raise exception 'NEW_DATE_ROWS_EXIST';
  end if;
  select count(*) into closed from flowme_private.tu_folders_v1 f where f.closed_on is not null;
  raise notice 'CLOSED_FOLDERS %', closed;
end;
$guard$;

-- tu_own_values_valid_v1(jsonb,boolean): the 20261202100000_flowme_tu_links_v1.sql body (2848a3bc176d977453907088bfb01584).
create or replace function flowme_private.tu_own_values_valid_v1(val jsonb, allow_goal boolean default false)
returns boolean language plpgsql immutable security invoker set search_path = ''
as $own$
declare
  k text;
  v jsonb;
  spec record;
  item jsonb;
  ik text;
  iv jsonb;
begin
  if pg_catalog.jsonb_typeof(val) <> 'object' then return false; end if;
  for k, v in select e.key, e.value from pg_catalog.jsonb_each(val) e loop
    if k = 'goal' then
      if not allow_goal or flowme_private.tu_goal_valid_v1(v) is not true then return false; end if;
      continue;
    end if;
    -- 링크: 0..5 items {url, label?}; url http/https, 1..2048 characters, no space or control character; label 1..100
    -- characters on one line without leading/trailing whitespace. Mirrors model/task-links.ts (isLinkList).
    if k = 'links' then
      if pg_catalog.jsonb_typeof(v) is distinct from 'array' or pg_catalog.jsonb_array_length(v) > 5 then return false; end if;
      for item in select e.value from pg_catalog.jsonb_array_elements(v) e loop
        if not flowme_private.tu_keys_internal_v1(item, array['url'], array['label'])
           or not flowme_private.tu_text_internal_v1(item->'url', 1, 2048)
           or (item->>'url') !~ '^https?://[^/?#]'
           or (item->>'url') ~ U&'[\0001-\0020\007F-\00A0\2028\2029\3000\FEFF]' then
          return false;
        end if;
        if item ? 'label' and (not flowme_private.tu_text_internal_v1(item->'label', 1, 100)
           or (item->>'label') ~ U&'[\0001-\001F\007F-\009F]'
           or (item->>'label') <> pg_catalog.btrim(item->>'label', E' \t\n\r\u000B\u000C\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF')) then
          return false;
        end if;
      end loop;
      continue;
    end if;
    -- 이어진 일: the id of the task this one follows (1..160 characters, not blank, like every row id). Tasks only:
    -- allow_goal is true only for tu_tasks_v1.own_values. Mirrors model/task-after.ts (isAfterId).
    if k = 'after' then
      if not allow_goal or not flowme_private.tu_text_internal_v1(v, 1, 160) or (v #>> '{}') !~ '\S' then return false; end if;
      continue;
    end if;
    -- 하위 항목 메모 '이번만': {checklist item id: memo}, 0..500 entries, id 1..160 characters (not blank), memo 1..2000.
    -- Occurrence overrides only: tasks pass allow_goal, repeats are refused in tu_repeat_valid_stage3. Mirrors
    -- model/item-memo.ts (isItemMemoMap).
    if k = 'item_memos' then
      if allow_goal or pg_catalog.jsonb_typeof(v) is distinct from 'object'
         or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(v)) > 500 then return false; end if;
      for ik, iv in select e.key, e.value from pg_catalog.jsonb_each(v) e loop
        if pg_catalog.length(ik) not between 1 and 160 or ik !~ '\S'
           or not flowme_private.tu_text_internal_v1(iv, 1, 2000) then
          return false;
        end if;
      end loop;
      continue;
    end if;
    select r.kind, r.min_len, r.max_len into spec
    from (values
      ('place',    'text', 1, 500),
      ('cost',     'text', 1, 500),
      ('supplies', 'text', 1, 500),
      ('duration', 'text', 1, 500)
    ) as r(name, kind, min_len, max_len)
    where r.name = k;
    if not found then return false; end if;
    if spec.kind = 'text' and not flowme_private.tu_text_internal_v1(v, spec.min_len, spec.max_len) then
      return false;
    end if;
  end loop;
  return true;
end;
$own$;
revoke all on function flowme_private.tu_own_values_valid_v1(jsonb, boolean) from public, anon, authenticated, service_role;

-- tu_repeat_valid_stage3(jsonb): the 20261202100000_flowme_tu_links_v1.sql body (33a759672db97eeccfe93cbf3e0e1b02).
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
  if not flowme_private.tu_keys_internal_v1(r,array['title','rule','ends','start_date'],array['memo','folder_id','time','checklist','notify_off','goal','own_values'])
    or (r ? 'goal' and r->'goal'<>'null'::jsonb and flowme_private.tu_goal_valid_v1(r->'goal') is not true)
    or (r ? 'own_values' and flowme_private.tu_own_values_valid_v1(r->'own_values',false) is not true)
    -- 20261202100000: item_memos is an occurrence's own ('이번만'); a repeat's item memo lives on its checklist item.
    or (r ? 'own_values' and r->'own_values' ? 'item_memos')
    or not flowme_private.tu_text_internal_v1(r->'title',1,2000) or r->>'title' ~ '[\r\n]'
    or not flowme_private.tu_date_internal_v1(r->'start_date') or r->>'start_date' is null
    or (r ? 'memo' and r->>'memo' is not null and not flowme_private.tu_text_internal_v1(r->'memo',0,20000))
    or (r ? 'time' and r->>'time' is not null and r->>'time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,6})?)?$')
    or (r ? 'notify_off' and jsonb_typeof(r->'notify_off') is distinct from 'boolean')
    or jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items)>500 then return false; end if;
  for a in select value from jsonb_array_elements(items) loop
    -- 20261202100000: an item may carry its '모든 회차' memo (1..2000 characters, several lines). Mirrors model/item-memo.ts.
    if not flowme_private.tu_keys_internal_v1(a,array['id','title'],array['memo']) or not flowme_private.tu_text_internal_v1(a->'id',1,160)
       or not flowme_private.tu_text_internal_v1(a->'title',1,2000) or a->>'title' ~ '[\r\n]'
       or (a ? 'memo' and not flowme_private.tu_text_internal_v1(a->'memo',1,2000)) then return false; end if;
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

-- tu_flow_project_v1(text,text): the 20261124140000_flowme_tu_progress_v1.sql body (d6c7473e7f3094cf8a7912c119a5dc1c).
create or replace function flowme_private.tu_flow_project_v1(source_flow text,source_version text)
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
    )
    -- 20261124140000: a step's goal (target, unit), only when it has one. Recorded numbers are never part of a Flow.
    ||case when jsonb_typeof(j.s#>'{goal,target}')='number' and jsonb_typeof(j.s#>'{goal,unit}')='string' then jsonb_build_object('goal',jsonb_build_object('target',j.s#>'{goal,target}','unit',j.s#>>'{goal,unit}')) else '{}'::jsonb end
    order by j.n) from jsonb_array_elements(v.steps) with ordinality j(s,n)),'[]'::jsonb))
  -- 20261124100000: the plan text, only when the version has one.
  || case when jsonb_typeof(v.ext->'planText')='string' and char_length(v.ext->>'planText') between 1 and 20000
       then jsonb_build_object('planText',v.ext->>'planText') else '{}'::jsonb end
  -- 20261124100000: the page's words, only when the version has them; six named keys, each rebuilt here: a string (else ''),
  -- a date (else null), one of four picture names with its label (else null).
  || case when jsonb_typeof(v.ext->'page')='object' then jsonb_build_object('page',jsonb_build_object(
       'check',case when jsonb_typeof(v.ext#>'{page,check}')='string' then left(v.ext#>>'{page,check}',40) else '' end,
       'warn',case when jsonb_typeof(v.ext#>'{page,warn}')='string' then left(v.ext#>>'{page,warn}',1000) else '' end,
       'where',case when jsonb_typeof(v.ext#>'{page,where}')='string' then left(v.ext#>>'{page,where}',1000) else '' end,
       'left',case when jsonb_typeof(v.ext#>'{page,left}')='string' then left(v.ext#>>'{page,left}',1000) else '' end,
       'checkedOn',case when jsonb_typeof(v.ext#>'{page,checkedOn}')='string' and v.ext#>>'{page,checkedOn}' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         then v.ext#>'{page,checkedOn}' else 'null'::jsonb end,
       'cover',case when jsonb_typeof(v.ext#>'{page,cover,kind}')='string' and v.ext#>>'{page,cover,kind}' in ('bag','walk','car','box')
         and jsonb_typeof(v.ext#>'{page,cover,label}')='string'
         then jsonb_build_object('kind',v.ext#>>'{page,cover,kind}','label',left(v.ext#>>'{page,cover,label}',60)) else 'null'::jsonb end))
     else '{}'::jsonb end
 from flowme_private.tu_flows_v1 h join flowme_private.tu_flow_versions_v1 v on v.owner_id=h.owner_id and v.flow_id=h.id
 where h.id=source_flow and not h.archived and v.status='published' and v.id=h.current_version_id
   and (source_version is null or source_version=v.id);
$pub$;
revoke all on function flowme_private.tu_flow_project_v1(text,text) from public,anon,authenticated,service_role;

-- tu_morning_rows_internal_v1(uuid,date): the 20261123090000_flowme_tu_morning_push_v1.sql body (56ed447d875f6b51010b10a1cd5c2119).
create or replace function flowme_private.tu_morning_rows_internal_v1(actor uuid, today date)
returns jsonb language sql stable security definer set search_path = ''
as $rows$
  with live as (
    select t.id, t.title, t.do_unit, t.do_date, t.do_time, t.due_date, t.sort_key
      from flowme_private.tu_tasks_v1 t
     where t.owner_id = actor and t.deleted_at is null and t.parent_id is null and t.status = 'open'
  ), today_rows as (
    select * from live where (do_unit = 'day' and do_date = today) or due_date = today
  )
  select pg_catalog.jsonb_build_object(
    'owner', actor,
    'total', (select count(*) from today_rows),
    'due', (select count(*) from live where due_date = today),
    'overdue', (select count(*) from live where due_date < today or (do_date is not null and case do_unit
        when 'day' then do_date when 'week' then do_date + 6
        when 'month' then (pg_catalog.date_trunc('month', do_date) + interval '1 month - 1 day')::date
        when 'year' then (pg_catalog.date_trunc('year', do_date) + interval '1 year - 1 day')::date end < today)),
    'firstDue', (select title from live where due_date = today order by do_time nulls last, sort_key limit 1),
    'firstTimed', (select pg_catalog.jsonb_build_object('time', pg_catalog.to_char(do_time, 'HH24:MI'), 'title', title)
                     from live where do_unit = 'day' and do_date = today and do_time is not null order by do_time, sort_key limit 1),
    'titles', coalesce((select pg_catalog.jsonb_agg(title order by do_time nulls last, sort_key)
                          from (select title, do_time, sort_key from today_rows order by do_time nulls last, sort_key limit 2) two), '[]'::jsonb));
$rows$;
revoke all on function flowme_private.tu_morning_rows_internal_v1(uuid, date) from public, anon, authenticated, service_role;

-- tu_folder_stage2(jsonb,jsonb): the 20261118132420_flowme_tu_stage2.sql body (33660a00f6adc9b6d500b2243b741bde).
create or replace function flowme_private.tu_folder_stage2(op jsonb, mark jsonb)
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

-- tu_apply_v1(text,text): the 20261118142210_flowme_tu_send_stop_v1.sql body (3c73a9c8bfc7db12531daed67a3c3793).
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
-- Its grants (execute to authenticated only, from 20261118124746) are kept by create or replace.

do $after$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_own_values_valid_v1(jsonb,boolean)');
  if got is distinct from '2848a3bc176d977453907088bfb01584' then raise exception 'AFTER_MISMATCH tu_own_values_valid_v1(jsonb,boolean) expected 2848a3bc176d977453907088bfb01584 got %',got; end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_repeat_valid_stage3(jsonb)');
  if got is distinct from '33a759672db97eeccfe93cbf3e0e1b02' then raise exception 'AFTER_MISMATCH tu_repeat_valid_stage3(jsonb) expected 33a759672db97eeccfe93cbf3e0e1b02 got %',got; end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_flow_project_v1(text,text)');
  if got is distinct from 'd6c7473e7f3094cf8a7912c119a5dc1c' then raise exception 'AFTER_MISMATCH tu_flow_project_v1(text,text) expected d6c7473e7f3094cf8a7912c119a5dc1c got %',got; end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_morning_rows_internal_v1(uuid,date)');
  if got is distinct from '56ed447d875f6b51010b10a1cd5c2119' then raise exception 'AFTER_MISMATCH tu_morning_rows_internal_v1(uuid,date) expected 56ed447d875f6b51010b10a1cd5c2119 got %',got; end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_folder_stage2(jsonb,jsonb)');
  if got is distinct from '33660a00f6adc9b6d500b2243b741bde' then raise exception 'AFTER_MISMATCH tu_folder_stage2(jsonb,jsonb) expected 33660a00f6adc9b6d500b2243b741bde got %',got; end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_apply_v1(text,text)');
  if got is distinct from '3c73a9c8bfc7db12531daed67a3c3793' then raise exception 'AFTER_MISMATCH tu_apply_v1(text,text) expected 3c73a9c8bfc7db12531daed67a3c3793 got %',got; end if;
end;
$after$;

commit;
