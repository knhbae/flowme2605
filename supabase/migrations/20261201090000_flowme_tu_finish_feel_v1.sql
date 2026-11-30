-- 끝낼 때 한 줄 v2 · 내 할 일 미니바, 안 1 (planning FINISH-NOTE-v2.md §5, needs the user's approval before it is applied):
-- how finishing felt is stored as fields.feel ('easy' | 'ok' | 'hard') on the same tu_record_notes_v1 row as the one-line note,
-- written by the existing note.put command. Mirrors RECORD_KEYS.feel in lib/flow/task-unit/model/record-extra.ts.
-- Requires 20261127100000 (applied 11/30). Replaces only tu_record_values_valid_v2 and only widens it: every row valid before
-- stays valid. No table, column, row, trigger or grant change. Not applied by this change.
begin;
set local search_path=pg_catalog;
do $guard$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p
    where p.oid=to_regprocedure('flowme_private.tu_record_values_valid_v2(jsonb)');
  if got is distinct from '45e4d804a1ff9535372b3840bc93fb52' and got is distinct from '8f4cfb0a3b1488d99de19227c790c8fb' then
    raise exception 'BASE_CHANGED tu_record_values_valid_v2(jsonb) expected 45e4d804a1ff9535372b3840bc93fb52 or 8f4cfb0a3b1488d99de19227c790c8fb got %',got;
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
        ('note', 'text', 1, 300, true),
        ('feel', 'choice', null, null, null)
      ) as r(key, ktype, min_len, max_len, single_line)
     where r.key = k;
    if not found then return false; end if;
    if ktype = 'text' then
      if not flowme_private.tu_text_internal_v1(v, min_len, max_len) then return false; end if;
      if single_line and (v #>> '{}') ~ U&'[\0001-\001F\007F-\009F]' then return false; end if;
    elsif ktype = 'choice' then
      if pg_catalog.jsonb_typeof(v) is distinct from 'string' or (v #>> '{}') not in ('easy', 'ok', 'hard') then return false; end if;
    else
      return false;
    end if;
  end loop;
  return true;
end;
$recval$;
revoke all on function flowme_private.tu_record_values_valid_v2(jsonb) from public,anon,authenticated,service_role;

commit;
