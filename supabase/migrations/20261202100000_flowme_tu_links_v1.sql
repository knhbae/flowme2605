-- 링크 항목 (planning LINK-FIELD-PLAN-v1.md; 사용자 12/1 승인: 여러 개 최대 5, 도메인 + 직접 붙인 이름, http·https만,
-- "tu_own_values_valid_v1 교체 승인"). own_values.links = [{url, label?}] on tasks (tu_tasks_v1.own_values), repeats
-- (tu_repeats_v1.own_values) and occurrence overrides (tu_occurrences_v1.ext.own_values). Mirrors isLinkList in
-- lib/flow/task-unit/model/task-links.ts and isValidOwnValues in model/task-extra.ts.
-- Requires 20261126160000 (applied 11/26). Replaces only flowme_private.tu_own_values_valid_v1(jsonb,boolean) and only widens it:
-- every value valid before stays valid (the text registry and the goal rule are byte-identical). No table, column, row, trigger
-- or grant change. Not applied by this change: the operator backs up, applies, then runs the _verify file.
-- Rollout: the app that reads links (wire.ts accepts them on repeat and occurrence rows) is deployed first, then this, then
-- LINKS_WRITE is turned on. An app before the read step refuses a pull page holding a repeat or occurrence with links.
-- Rollback: supabase/rollback/20261202100000_flowme_tu_links_v1.sql (stops with LINK_ROWS_EXIST while any row still holds links).
begin;
set local search_path=pg_catalog;
do $guard$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p
    where p.oid=to_regprocedure('flowme_private.tu_own_values_valid_v1(jsonb,boolean)');
  if got is distinct from 'd2bfa75c8ec533b1e5b8e585de0d55a0' and got is distinct from '25a0de5d0a3a8ade3ab9e47235e21e1a' then
    raise exception 'BASE_CHANGED tu_own_values_valid_v1(jsonb,boolean) expected d2bfa75c8ec533b1e5b8e585de0d55a0 or 25a0de5d0a3a8ade3ab9e47235e21e1a got %',got;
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

commit;
