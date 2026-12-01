-- 링크 항목 + 이어진 일 + 하위 항목 메모 (one database change, 사용자 12/1 승인 "ㅇㅇ 그렇게해주세요").
-- 링크 (planning LINK-FIELD-PLAN-v1.md; 여러 개 최대 5, 도메인 + 직접 붙인 이름, http·https만): own_values.links = [{url, label?}]
--   on tasks (tu_tasks_v1.own_values), repeats (tu_repeats_v1.own_values) and occurrence overrides
--   (tu_occurrences_v1.ext.own_values). Mirrors model/task-links.ts.
-- 이어진 일 (detail-move step2-survey 2): own_values.after = the id of the task this one follows, on tasks only. The finished
--   side's "→ 이어짐" is found by looking backwards and is not stored. Mirrors model/task-after.ts.
-- 하위 항목 메모 (step2-survey 1): '모든 회차' = tu_repeats_v1.checklist[].memo; '이번만' = the occurrence override's
--   own_values.item_memos = {item id: memo}. Kept in the override because occ.put already validates that object with
--   tu_own_values_valid_v1 (replaced here anyway): no new ext key, no change to the op functions or to record notes.
--   Mirrors model/item-memo.ts.
-- Requires 20261126160000 (applied 11/26). Replaces only flowme_private.tu_own_values_valid_v1(jsonb,boolean) and
-- flowme_private.tu_repeat_valid_stage3(jsonb), and both only widen: every value valid before stays valid (texts, goal, the
-- repeat rule/ends/fields are byte-identical). No table, column, row, trigger or grant change. Not applied by this change:
-- the operator backs up, applies, then runs the _verify file.
-- Rollout (docs/specs/2026-12-01-links-time-blocks/ROLLOUT.md): the read app (TU_READ_LEVEL 2) first, FLOWME_TU_MIN_READ=2,
-- then this, then FLOWME_TU_FIELDS_WRITE=on, then the app switches. An app below read level 2 refuses a pull page holding a
-- repeat or occurrence with these keys, which is why the server keeps such apps out first.
-- Rollback: supabase/rollback/20261202100000_flowme_tu_links_v1.sql (stops with NEW_FIELD_ROWS_EXIST while any row still holds one of the keys).
begin;
set local search_path=pg_catalog;
do $guard$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_own_values_valid_v1(jsonb,boolean)');
  if got is distinct from 'd2bfa75c8ec533b1e5b8e585de0d55a0' and got is distinct from '2848a3bc176d977453907088bfb01584' then
    raise exception 'BASE_CHANGED tu_own_values_valid_v1(jsonb,boolean) expected d2bfa75c8ec533b1e5b8e585de0d55a0 or 2848a3bc176d977453907088bfb01584 got %',got;
  end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_repeat_valid_stage3(jsonb)');
  if got is distinct from '1ace018136c2310fedd35f06245341a4' and got is distinct from '33a759672db97eeccfe93cbf3e0e1b02' then
    raise exception 'BASE_CHANGED tu_repeat_valid_stage3(jsonb) expected 1ace018136c2310fedd35f06245341a4 or 33a759672db97eeccfe93cbf3e0e1b02 got %',got;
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

commit;
