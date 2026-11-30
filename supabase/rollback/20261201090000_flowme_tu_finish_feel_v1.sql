-- Rollback of 20261201090000_flowme_tu_finish_feel_v1: tu_record_values_valid_v2 back to its 20261127100000 body (note only).
-- Stops if any row still holds a feel: the narrower check would refuse the next write to that row. Clear those first by the
-- app (unchecking a finish, or the record line), or decide on the rows with the user; this file changes no rows.
-- Roll this back before the 20261127100000 rollback (that one pins the 20261127100000 body).
begin;
set local search_path=pg_catalog;
do $guard$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p
    where p.oid=to_regprocedure('flowme_private.tu_record_values_valid_v2(jsonb)');
  if got is distinct from '8f4cfb0a3b1488d99de19227c790c8fb' and got is distinct from '45e4d804a1ff9535372b3840bc93fb52' then
    raise exception 'BASE_CHANGED tu_record_values_valid_v2(jsonb) expected 8f4cfb0a3b1488d99de19227c790c8fb or 45e4d804a1ff9535372b3840bc93fb52 got %',got;
  end if;
  if exists(select from flowme_private.tu_record_notes_v1 n where n.fields ? 'feel')
     or exists(select from flowme_private.tu_day_records_v1 r where r.ext->'rec_values' ? 'feel')
     or exists(select from flowme_private.tu_occurrences_v1 o where o.ext->'rec_values' ? 'feel') then
    raise exception 'FEEL_ROWS_EXIST';
  end if;
end;
$guard$;

create or replace function flowme_private.tu_record_values_valid_v2(val jsonb)
returns boolean language plpgsql immutable security invoker set search_path = ''
as $recval$
declare
  k text;
  v jsonb;
  ktype text;
  min_len integer;
  max_len integer;
  single_line boolean;
begin
  if pg_catalog.jsonb_typeof(val) is distinct from 'object' then return false; end if;
  for k, v in select e.key, e.value from pg_catalog.jsonb_each(val) as e(key, value) loop
    select r.ktype, r.min_len, r.max_len, r.single_line
      into ktype, min_len, max_len, single_line
      from (values
        ('note', 'text', 1, 300, true)
      ) as r(key, ktype, min_len, max_len, single_line)
     where r.key = k;
    if not found then return false; end if;
    if ktype = 'text' then
      if not flowme_private.tu_text_internal_v1(v, min_len, max_len) then return false; end if;
      if single_line and (v #>> '{}') ~ U&'[\0001-\001F\007F-\009F]' then return false; end if;
    else
      return false;
    end if;
  end loop;
  return true;
end;
$recval$;
revoke all on function flowme_private.tu_record_values_valid_v2(jsonb) from public,anon,authenticated,service_role;

commit;
