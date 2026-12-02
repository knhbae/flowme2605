-- DRAFT, not applied. Written 2026-12-03 from planning BATCH-PLAN-v1.4.md §4 (D1, D2, D4', D7, D6) and spec/batch-v1.4/TECH-DESIGN.md.
-- Not in the repo yet: when it moves to supabase/migrations/, drop "_draft" from the name and re-pin the applied md5 values in
-- the _precheck/_verify files (they are computed from this file's bodies; any edit changes them).
--
-- 묶음 v1.4 데이터 (반복 넓히기 · Flow 이정표/묶음/박힌 날짜 · 이어진 날짜). No table, column, row, trigger or grant change.
-- Four functions are replaced. The first three only widen: every value valid before stays valid. The fourth (morning
-- overdue count) is the one narrowing change, see its note below.
--   flowme_private.tu_own_values_valid_v1(jsonb,boolean)  D7: tasks may hold
--       base     = {id, gap:{months, days}}  the task (milestone or step) this task's date counts from; date = base date
--                  + months (day kept, clamped to the month's last day) + days. Mirrors the planned model/task-base.ts.
--       due_base = {id, gap:{months, days}}  the same for due_date (period rule 'A ~ B' where B counts from a milestone;
--                  TECH-DESIGN §1 D7b; kept by the 12/3 decision).
--       milestone = true                     the row is an 이정표 (no check, never late, outside progress).
--       All three: tasks only (allow_goal), like 'after'. Repeats and occurrence overrides refuse them.
--       Not checked here (no row access in an immutable validator): that base.id exists, is not the task itself, and that
--       the chain has no loop, or that base.id is in the same folder (BATCH-PLAN §12: no cross-folder base). The app refuses those on save
--       (TECH-DESIGN §1-4) and every reader treats a loop, another folder's task or a chain
--       deeper than 32 as unlinked.
--   flowme_private.tu_repeat_valid_stage3(jsonb)  D1, D2, D6:
--       D1 yearly {freq, months:[2..12 distinct, ascending, 1..12], month_day 1..31}  (매년 3·6·9·12월 1일)
--       D2 interval rule may hold from:'plan' (정해진 날부터). Absent = 끝낸 날부터 (today's behaviour). Only with interval.
--       D6 yearly {freq, calendar:'lunar', month 1..12, month_day 1..30, leap?:true}  (매년 음력 3월 5일, 윤달)
--   flowme_private.tu_flow_project_v1(text,text)  D4': the public projection also names, only when a version has them,
--       ext.anchors [{key,label,base?:{key,months,days}}], ext.sections [{key,label,anchorKey}], and per step
--       anchorKey, sectionKey, dueDate, when.date (with when.unit 'fixed'), and the repeat rule keys months, from, calendar,
--       leap. Versions without them project byte-identically to before.
--   tu_own_values_valid_v1 also takes checks (0..8 distinct words from a fixed list: the parser's 'needs a look' tags) and
--       section (the 묶음 key, like a row id). Tasks only.
--   flowme_private.tu_morning_rows_internal_v1(uuid,date)  BATCH-PLAN §12: the morning push's overdue count follows the new
--       rule (due passed; with no due, the do period ended; an 이정표 never). The only change that narrows: a task whose due is still ahead
--       stops counting as overdue the moment this applies, before the app's own overdue.ts change ships (TECH-DESIGN §5 R6).
-- Base bodies (md5 of prosrc, \r removed), computed from the repo files at ad7c2f0a:
--   tu_own_values_valid_v1   2848a3bc176d977453907088bfb01584  (20261202100000_flowme_tu_links_v1.sql, applied 12/2)
--   tu_repeat_valid_stage3   33a759672db97eeccfe93cbf3e0e1b02  (20261202100000_flowme_tu_links_v1.sql, applied 12/2)
--   tu_flow_project_v1       d6c7473e7f3094cf8a7912c119a5dc1c  (20261124140000_flowme_tu_progress_v1.sql, applied 11/24;
--                                                              not redefined since)
--   tu_morning_rows_internal_v1 56ed447d875f6b51010b10a1cd5c2119  (20261123090000_flowme_tu_morning_push_v1.sql, the only definition)
-- Rollout (TECH-DESIGN §3): read app (TU_READ_LEVEL 3) → every device reloaded → FLOWME_TU_MIN_READ=3 → backup → this →
-- verify → FLOWME_TU_DATES_WRITE=on → app switches. An app below read level 3 refuses a pull page holding a repeat with the
-- new rule keys, and would edit tasks with base without following P3, which is why the server keeps such apps out first.
-- Rollback (not drafted yet): put back the four base bodies; stop with NEW_DATE_ROWS_EXIST while any row holds base,
-- due_base, milestone, checks, section, months, from, calendar, or a published version holds anchors/sections. The morning
-- body alone can go back at any time (no rows depend on it).
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $guard$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_own_values_valid_v1(jsonb,boolean)');
  if got is distinct from '2848a3bc176d977453907088bfb01584' and got is distinct from 'e5c6427e71a1fd7fefe9cef3bcaba460' then
    raise exception 'BASE_CHANGED tu_own_values_valid_v1(jsonb,boolean) expected 2848a3bc176d977453907088bfb01584 or e5c6427e71a1fd7fefe9cef3bcaba460 got %',got;
  end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_repeat_valid_stage3(jsonb)');
  if got is distinct from '33a759672db97eeccfe93cbf3e0e1b02' and got is distinct from '613a7628a6040ad51817590ca92294c0' then
    raise exception 'BASE_CHANGED tu_repeat_valid_stage3(jsonb) expected 33a759672db97eeccfe93cbf3e0e1b02 or 613a7628a6040ad51817590ca92294c0 got %',got;
  end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_flow_project_v1(text,text)');
  if got is distinct from 'd6c7473e7f3094cf8a7912c119a5dc1c' and got is distinct from '78b13227389f9fe434bac38c03062872' then
    raise exception 'BASE_CHANGED tu_flow_project_v1(text,text) expected d6c7473e7f3094cf8a7912c119a5dc1c or 78b13227389f9fe434bac38c03062872 got %',got;
  end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_morning_rows_internal_v1(uuid,date)');
  if got is distinct from '56ed447d875f6b51010b10a1cd5c2119' and got is distinct from '89b07f59c3fdc28af52d04d4b3409d66' then
    raise exception 'BASE_CHANGED tu_morning_rows_internal_v1(uuid,date) expected 56ed447d875f6b51010b10a1cd5c2119 or 89b07f59c3fdc28af52d04d4b3409d66 got %',got;
  end if;
end;
$guard$;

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
    -- 20261204100000 (D7) 이어진 날짜: base / due_base = {id, gap:{months, days}}. id like every row id (1..160, not
    -- blank); months -1200..1200 and days -36500..36500, whole numbers (flow-wire flowOffset's ranges). {0,0} is allowed
    -- ('같은 날' chains, D-day steps). Tasks only. Mirrors the planned model/task-base.ts (isTaskBase).
    if k = 'base' or k = 'due_base' then
      if not allow_goal
         or not flowme_private.tu_keys_internal_v1(v, array['id','gap'])
         or not flowme_private.tu_text_internal_v1(v->'id', 1, 160) or (v->>'id') !~ '\S'
         or not flowme_private.tu_keys_internal_v1(v->'gap', array['months','days'])
         or pg_catalog.jsonb_typeof(v #> '{gap,months}') is distinct from 'number'
         or pg_catalog.jsonb_typeof(v #> '{gap,days}') is distinct from 'number' then
        return false;
      end if;
      if (v #> '{gap,months}')::numeric not between -1200 and 1200
         or (v #> '{gap,months}')::numeric <> pg_catalog.trunc((v #> '{gap,months}')::numeric)
         or (v #> '{gap,days}')::numeric not between -36500 and 36500
         or (v #> '{gap,days}')::numeric <> pg_catalog.trunc((v #> '{gap,days}')::numeric) then
        return false;
      end if;
      continue;
    end if;
    -- 20261204100000 (D7) 이정표: milestone = true, tasks only. No other value (absent = an ordinary task).
    if k = 'milestone' then
      if not allow_goal or v is distinct from 'true'::jsonb then return false; end if;
      continue;
    end if;
    -- 20261204100000 확인 표시: checks = the parser's 'needs a look' tags, 0..8 distinct words from a fixed list. Tasks
    -- only. Mirrors the planned model/task-checks.ts (isTaskChecks); a new word needs a new migration.
    if k = 'checks' then
      if not allow_goal or pg_catalog.jsonb_typeof(v) is distinct from 'array' or pg_catalog.jsonb_array_length(v) > 8
         or (select pg_catalog.count(distinct e.value) from pg_catalog.jsonb_array_elements(v) e) <> pg_catalog.jsonb_array_length(v) then
        return false;
      end if;
      for item in select e.value from pg_catalog.jsonb_array_elements(v) e loop
        if pg_catalog.jsonb_typeof(item) is distinct from 'string'
           or (item #>> '{}') <> all (array['no-base','near-name','ampm','unreadable','multiple-dates','duplicate',
                                            'checkmark','year-far','typo','weekday-mismatch']) then
          return false;
        end if;
      end loop;
      continue;
    end if;
    -- 20261204100000 묶음: section = the key of the 묶음 (section) this task sits in, like every row id (1..160, not
    -- blank). Tasks only. Mirrors the planned model/task-section.ts (isSectionKey).
    if k = 'section' then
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

create or replace function flowme_private.tu_repeat_valid_stage3(r jsonb)
returns boolean language plpgsql immutable security invoker set search_path = ''
as $body$
declare rule jsonb:=r->'rule'; f text:=rule->>'freq'; ending jsonb:=r->'ends'; items jsonb:=coalesce(r->'checklist','[]'); a jsonb; v jsonb;
begin
  if rule ? 'interval' then
    if not flowme_private.tu_uint_internal_v1(rule->'interval') or f not in ('daily','weekly','monthly')
      or (rule->>'interval')::numeric not between 1 and (case f when 'daily' then 365 when 'weekly' then 52 else 24 end)
      or rule ?| array['period_only','nth'] or f='weekly' and jsonb_array_length(rule->'weekdays')<>1 then return false;end if;
    -- 20261204100000 (D2): 세는 기준. from:'plan' counts from the planned day; absent counts from the day it was finished.
    if rule ? 'from' and rule->'from' is distinct from '"plan"'::jsonb then return false; end if;
    return flowme_private.tu_repeat_valid_stage3(jsonb_set(r,'{rule}',rule-'interval'-'from'));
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
  -- 20261204100000 (D6): 음력 매년. month 1..12, month_day 1..30 (a 29-day month shows its 29th), leap only as true
  -- (윤달; a year without that leap month shows the ordinary month's day). Mirrors the planned repeat/lunar.ts.
  if f='yearly' and rule ? 'calendar' then
    return flowme_private.tu_keys_internal_v1(rule,array['freq','calendar','month','month_day'],array['leap'])
      and rule->'calendar'='"lunar"'::jsonb
      and flowme_private.tu_uint_internal_v1(rule->'month') and (rule->>'month')::int between 1 and 12
      and flowme_private.tu_uint_internal_v1(rule->'month_day') and (rule->>'month_day')::int between 1 and 30
      and (not rule ? 'leap' or rule->'leap'='true'::jsonb);
  end if;
  -- 20261204100000 (D1): 매년 여러 달. months 2..12 numbers 1..12, strictly ascending (one spelling per rule); month_day
  -- 1..31 (31 = the month's last day, as yearly/monthly already read it).
  if f='yearly' and rule ? 'months' then
    a:=rule->'months';
    return flowme_private.tu_keys_internal_v1(rule,array['freq','months','month_day'])
      and jsonb_typeof(a)='array' and jsonb_array_length(a) between 2 and 12
      and not exists(select 1 from jsonb_array_elements(a)e where jsonb_typeof(e)<>'number' or e::text !~ '^([1-9]|1[0-2])$')
      and not exists(select 1 from jsonb_array_elements(a) with ordinality x(e,n) join jsonb_array_elements(a) with ordinality y(e,n) on y.n=x.n-1
        where jsonb_typeof(x.e)='number' and jsonb_typeof(y.e)='number' and x.e::text::int<=y.e::text::int)
      and flowme_private.tu_uint_internal_v1(rule->'month_day') and (rule->>'month_day')::int between 1 and 31;
  end if;
  return f in ('monthly','yearly') and flowme_private.tu_uint_internal_v1(rule->'month_day') and (rule->>'month_day')::int between 1 and 31
    and (f='monthly' and flowme_private.tu_keys_internal_v1(rule,array['freq','month_day'])
      or f='yearly' and flowme_private.tu_keys_internal_v1(rule,array['freq','month','month_day'])
        and flowme_private.tu_uint_internal_v1(rule->'month') and (rule->>'month')::int between 1 and 12);
exception when data_exception then return false;
end;
$body$;
revoke all on function flowme_private.tu_repeat_valid_stage3(jsonb) from public, anon, authenticated, service_role;

create or replace function flowme_private.tu_flow_project_v1(source_flow text,source_version text)
returns jsonb language sql stable security invoker set search_path=''
as $pub$
 select jsonb_build_object('flowId',h.id,'versionId',v.id,'number',v.number,'publishedAt',v.published_at,
   'title',v.title,'summary',v.summary,'anchor',v.anchor,'authorLabel',v.author_label,
   'source',jsonb_build_object('kind',v.source->>'kind','label',v.source->>'label','url',v.source->>'url'),
   'steps',coalesce((select jsonb_agg(jsonb_build_object('id',j.s->>'id','title',j.s->>'title','description',j.s->>'description',
    'completion',j.s->>'completion','sourceUrl',j.s->>'sourceUrl','caution',j.s->>'caution',
    'when',jsonb_build_object('unit',j.s#>>'{when,unit}','offset',j.s#>'{when,offset}')
      -- 20261204100000 (D4'): a 박힌 날짜 step names its day, 'MM-DD' or 'YYYY-MM-DD', only with unit 'fixed'.
      ||case when j.s#>>'{when,unit}'='fixed' and jsonb_typeof(j.s#>'{when,date}')='string'
        and j.s#>>'{when,date}' ~ '^([0-9]{4}-)?[0-9]{2}-[0-9]{2}$' then jsonb_build_object('date',j.s#>>'{when,date}') else '{}'::jsonb end,
    'time',j.s->>'time','dueOffset',j.s->'dueOffset',
    'subchecks',coalesce((select jsonb_agg(jsonb_build_object('id',c.x->>'id','title',c.x->>'title') order by c.n)
      from jsonb_array_elements(j.s->'subchecks') with ordinality c(x,n)),'[]'::jsonb),
    'repeat',case when jsonb_typeof(j.s->'repeat')='object' then jsonb_build_object('count',j.s#>'{repeat,count}','untilOffset',j.s#>'{repeat,untilOffset}',
      'rule',(select jsonb_object_agg(k.key,case when k.key='nth' then jsonb_build_object('week',k.value->'week','weekday',k.value->'weekday') else k.value end)
        from jsonb_each(j.s#>'{repeat,rule}') k where k.key in ('freq','interval','weekdays','month_day','nth','month','period_only','months','from','calendar','leap'))) end
    )
    -- 20261124140000: a step's goal (target, unit), only when it has one. Recorded numbers are never part of a Flow.
    ||case when jsonb_typeof(j.s#>'{goal,target}')='number' and jsonb_typeof(j.s#>'{goal,unit}')='string' then jsonb_build_object('goal',jsonb_build_object('target',j.s#>'{goal,target}','unit',j.s#>>'{goal,unit}')) else '{}'::jsonb end
    -- 20261204100000 (D4'): which 이정표 the step counts from, which 묶음 it is in, and a 박힌 마감 day (period 'A ~ B' with a
    -- calendar B), each only when the step has it.
    ||case when jsonb_typeof(j.s->'anchorKey')='string' then jsonb_build_object('anchorKey',left(j.s->>'anchorKey',40)) else '{}'::jsonb end
    ||case when jsonb_typeof(j.s->'sectionKey')='string' then jsonb_build_object('sectionKey',left(j.s->>'sectionKey',40)) else '{}'::jsonb end
    ||case when jsonb_typeof(j.s->'dueDate')='string' and j.s->>'dueDate' ~ '^([0-9]{4}-)?[0-9]{2}-[0-9]{2}$'
      then jsonb_build_object('dueDate',j.s->>'dueDate') else '{}'::jsonb end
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
  -- 20261204100000 (D4'): the Flow's 이정표 (at most 3; a chained one names its parent key and gap) and 묶음 (at most 8, each
  -- with its 이정표 key or null), only when the version has them; each element rebuilt from its named keys. The limits are
  -- the write check's (flow-wire validDraft); a reader drops a Flow that breaks them (lenientPublic).
  || case when jsonb_typeof(v.ext->'anchors')='array' then jsonb_build_object('anchors',(select coalesce(jsonb_agg(
       jsonb_build_object('key',left(a.x->>'key',40),'label',left(a.x->>'label',100))
       ||case when jsonb_typeof(a.x->'base')='object' then jsonb_build_object('base',jsonb_build_object('key',left(a.x#>>'{base,key}',40),
         'months',a.x#>'{base,months}','days',a.x#>'{base,days}')) else '{}'::jsonb end
       order by a.n),'[]'::jsonb) from jsonb_array_elements(v.ext->'anchors') with ordinality a(x,n) where jsonb_typeof(a.x)='object'))
     else '{}'::jsonb end
  || case when jsonb_typeof(v.ext->'sections')='array' then jsonb_build_object('sections',(select coalesce(jsonb_agg(
       jsonb_build_object('key',left(c.x->>'key',40),'label',left(c.x->>'label',100),
         'anchorKey',case when jsonb_typeof(c.x->'anchorKey')='string' then to_jsonb(left(c.x->>'anchorKey',40)) else 'null'::jsonb end)
       order by c.n),'[]'::jsonb) from jsonb_array_elements(v.ext->'sections') with ordinality c(x,n) where jsonb_typeof(c.x)='object'))
     else '{}'::jsonb end
 from flowme_private.tu_flows_v1 h join flowme_private.tu_flow_versions_v1 v on v.owner_id=h.owner_id and v.flow_id=h.id
 where h.id=source_flow and not h.archived and v.status='published' and v.id=h.current_version_id
   and (source_version is null or source_version=v.id);
$pub$;
revoke all on function flowme_private.tu_flow_project_v1(text,text) from public,anon,authenticated,service_role;

-- 20261204100000 (BATCH-PLAN §12 overdue): the morning push counts a task as overdue only when its due date has passed,
-- or, with no due date, when the end of its day/week/month/year is before today. A task with a due date still ahead is
-- never overdue here (more than 3 days left = '마감 대기', 3 days or fewer = '곧 마감'). An 이정표 (own_values milestone,
-- no check, P2) is never overdue either: it stays open after its day by design. Mirrors compute/overdue.ts
-- (overdueState, overdueList). Body as 20261123090000 except that expression and own_values in the live CTE (read only
-- for it); same JSON keys, same ACL.
create or replace function flowme_private.tu_morning_rows_internal_v1(actor uuid, today date)
returns jsonb language sql stable security definer set search_path = ''
as $rows$
  with live as (
    select t.id, t.title, t.do_unit, t.do_date, t.do_time, t.due_date, t.sort_key, t.own_values
      from flowme_private.tu_tasks_v1 t
     where t.owner_id = actor and t.deleted_at is null and t.parent_id is null and t.status = 'open'
  ), today_rows as (
    select * from live where (do_unit = 'day' and do_date = today) or due_date = today
  )
  select pg_catalog.jsonb_build_object(
    'owner', actor,
    'total', (select count(*) from today_rows),
    'due', (select count(*) from live where due_date = today),
    'overdue', (select count(*) from live where not (own_values ? 'milestone') and (due_date < today or (due_date is null and do_date is not null and case do_unit
        when 'day' then do_date when 'week' then do_date + 6
        when 'month' then (pg_catalog.date_trunc('month', do_date) + interval '1 month - 1 day')::date
        when 'year' then (pg_catalog.date_trunc('year', do_date) + interval '1 year - 1 day')::date end < today))),
    'firstDue', (select title from live where due_date = today order by do_time nulls last, sort_key limit 1),
    'firstTimed', (select pg_catalog.jsonb_build_object('time', pg_catalog.to_char(do_time, 'HH24:MI'), 'title', title)
                     from live where do_unit = 'day' and do_date = today and do_time is not null order by do_time, sort_key limit 1),
    'titles', coalesce((select pg_catalog.jsonb_agg(title order by do_time nulls last, sort_key)
                          from (select title, do_time, sort_key from today_rows order by do_time nulls last, sort_key limit 2) two), '[]'::jsonb));
$rows$;
revoke all on function flowme_private.tu_morning_rows_internal_v1(uuid, date) from public, anon, authenticated, service_role;

commit;
