-- Read-only checks for 20261201120000_flowme_tu_ongoing_marker_v2. Changes nothing.
-- Before applying: result PASS_FRESH_BASELINE for both rows is the go-ahead; ALREADY_APPLIED for both means it is in;
-- anything else (one of each, another md5, a missing function) is a stop.
-- After applying: both rows ALREADY_APPLIED, acl_ok true for both, then the 하는 중 counts (dated ones appear only after v2).
-- The two helper rows are read, never replaced: they say PASS_FRESH_BASELINE before and after.
begin read only;
set local search_path=pg_catalog;
select s.signature,
       case md5(replace(p.prosrc,E'\r',''))
         when s.base_md5 then 'PASS_FRESH_BASELINE'
         when s.applied_md5 then 'ALREADY_APPLIED'
         else 'STOP' end as result,
       md5(replace(p.prosrc,E'\r','')) as actual_md5,
       not exists(select from (values ('anon'),('authenticated'),('service_role')) a(role_name)
         where has_function_privilege(a.role_name,p.oid,'execute')) as acl_ok,
       current_setting('transaction_read_only') as read_only
from (values
  ('tu_task_ongoing_op_v1(jsonb,jsonb)','7c01e4611e10ab142b43a8569066521d','b6395a85f41e4d30080ce90fa4d802df'),
  ('tu_operation_internal_v1(jsonb,jsonb)','6c0f17dbccd1f58c918b6716a966fe5f','e305e90d1851a9bd572d67a0d070a363'),
  ('tu_ongoing_valid_v1(jsonb)','2cf4d650909edfb88a22c0d538662363','2cf4d650909edfb88a22c0d538662363'),
  ('tu_record_note_op_v2(jsonb,jsonb)','4106e2ffbecec11dc614574ffe681890','4106e2ffbecec11dc614574ffe681890')
) s(signature,base_md5,applied_md5)
left join pg_proc p on p.oid=to_regprocedure('flowme_private.'||s.signature);
-- 하는 중 rows: all, and those with a date (0 until a v2 app writes one).
select count(*) filter (where true) as ongoing_rows,
       count(*) filter (where t.do_unit<>'none') as ongoing_dated,
       count(*) filter (where t.do_time is not null) as ongoing_timed
from flowme_private.tu_tasks_v1 t
where t.deleted_at is null and t.ext ? 'ongoing' and flowme_private.tu_ongoing_valid_v1(t.ext->'ongoing');
rollback;
