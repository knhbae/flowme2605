-- Read-only post-apply verification of 20261201090000_flowme_tu_finish_feel_v1. Changes nothing.
begin read only;
set local search_path=pg_catalog;
do $guard$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p
    where p.oid=to_regprocedure('flowme_private.tu_record_values_valid_v2(jsonb)');
  if got is distinct from '8f4cfb0a3b1488d99de19227c790c8fb' then
    raise exception 'BASE_CHANGED tu_record_values_valid_v2(jsonb) expected 8f4cfb0a3b1488d99de19227c790c8fb got %',got;
  end if;
end;
$guard$;
do $acl$
begin
  if exists(select from (values ('anon'),('authenticated'),('service_role')) actor(role_name)
       where has_function_privilege(actor.role_name,'flowme_private.tu_record_values_valid_v2(jsonb)','execute')) then
    raise exception 'FEEL_ACL_CHANGED';
  end if;
end;
$acl$;
-- The same answers as RECORD_KEYS in lib/flow/task-unit/model/record-extra.ts (finish-prompt.test.ts checks the app side).
do $answers$
begin
  if not flowme_private.tu_record_values_valid_v2('{"note":"영수증 정리"}'::jsonb)
     or not flowme_private.tu_record_values_valid_v2('{"feel":"hard"}'::jsonb)
     or not flowme_private.tu_record_values_valid_v2('{"feel":"easy","note":"영수증 정리"}'::jsonb)
     or not flowme_private.tu_record_values_valid_v2('{"feel":"ok"}'::jsonb)
     or not flowme_private.tu_record_values_valid_v2('{}'::jsonb)
     or flowme_private.tu_record_values_valid_v2('{"feel":"great"}'::jsonb)
     or flowme_private.tu_record_values_valid_v2('{"feel":""}'::jsonb)
     or flowme_private.tu_record_values_valid_v2('{"feel":1}'::jsonb)
     or flowme_private.tu_record_values_valid_v2('{"feel":["hard"]}'::jsonb)
     or flowme_private.tu_record_values_valid_v2('{"mood":"hard"}'::jsonb)
     or flowme_private.tu_record_values_valid_v2('{"note":""}'::jsonb) then
    raise exception 'FEEL_VALIDATOR_ANSWERS';
  end if;
end;
$answers$;
-- How many day rows already hold a feel (0 until the app's FINISH_FEEL_WRITE is turned on).
select count(*) as feel_rows from flowme_private.tu_record_notes_v1 n where n.fields ? 'feel';
rollback;
