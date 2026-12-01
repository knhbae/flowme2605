-- Rollback of 20261202100000_flowme_tu_links_v1: tu_own_values_valid_v1 back to its 20261126160000 body (texts + goal, no links).
-- Stops if any row still holds links: the narrower check would refuse the next write that carries that row's own_values.
-- Clear those first through the app (remove the links) or decide on the rows with the user; this file changes no rows.
begin;
set local search_path=pg_catalog;
do $guard$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p
    where p.oid=to_regprocedure('flowme_private.tu_own_values_valid_v1(jsonb,boolean)');
  if got is distinct from '25a0de5d0a3a8ade3ab9e47235e21e1a' and got is distinct from 'd2bfa75c8ec533b1e5b8e585de0d55a0' then
    raise exception 'BASE_CHANGED tu_own_values_valid_v1(jsonb,boolean) expected 25a0de5d0a3a8ade3ab9e47235e21e1a or d2bfa75c8ec533b1e5b8e585de0d55a0 got %',got;
  end if;
  if exists(select from flowme_private.tu_tasks_v1 t where t.own_values ? 'links')
     or exists(select from flowme_private.tu_repeats_v1 r where r.own_values ? 'links')
     or exists(select from flowme_private.tu_occurrences_v1 o where o.ext->'own_values' ? 'links') then
    raise exception 'LINK_ROWS_EXIST';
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
begin
  if pg_catalog.jsonb_typeof(val) <> 'object' then return false; end if;
  for k, v in select e.key, e.value from pg_catalog.jsonb_each(val) e loop
    if k = 'goal' then
      if not allow_goal or flowme_private.tu_goal_valid_v1(v) is not true then return false; end if;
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
