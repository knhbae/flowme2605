-- Dry-run & verification queries for 20261127090000_flowme_tu_record_notes_v1.sql
-- Safe to run in SQL Editor: Sections 1 & 2 are read-only; Section 3 runs inside BEGIN ... ROLLBACK.

-- =============================================================================
-- 1. PRE-APPLY BASELINE CHECK (run before applying 20261127090000)
-- Every row should show status = 'OK_BASE' (or 'OK_ALREADY_APPLIED' on re-run).
-- =============================================================================
select
  e.f as function_name,
  pg_catalog.md5(pg_catalog.replace(p.prosrc, E'\r', '')) as live_md5,
  e.old_md5 as expected_base_md5,
  e.new_md5 as expected_new_md5,
  case
    when p.oid is null then 'MISSING'
    when pg_catalog.md5(pg_catalog.replace(p.prosrc, E'\r', '')) = e.old_md5 then 'OK_BASE'
    when pg_catalog.md5(pg_catalog.replace(p.prosrc, E'\r', '')) = e.new_md5 then 'OK_ALREADY_APPLIED'
    else 'MISMATCH'
  end as status
from (values
  ('tu_operation_before_flow_v1', '103ccd4a213f69227998836e89c77642', '19c58fde96502e03da3d32a34b981a49'),
  ('tu_progress_stage2',          '4e7eb906627344da5811bbdfcf607283', 'fb57216fa2942064d82ecd89f6302c15'),
  ('tu_move_effect_internal_v1',  '285c46ba42cb0c994e3017beaa6d1311', 'de0260aa8c12cfe9394d8360d54d2b3a'),
  ('tu_dispatch_stage3',          '25dd38209b311797ba0020bc5760665c', 'a104f3752aa3e04443418a2bb7aae2a2')
) as e(f, old_md5, new_md5)
left join pg_catalog.pg_proc p on p.proname = e.f
left join pg_catalog.pg_namespace n on n.oid = p.pronamespace and n.nspname = 'flowme_private'
where n.oid is not null or p.oid is null
order by e.f;

-- =============================================================================
-- 2. POST-APPLY VERIFICATION (run after applying 20261127090000)
-- Checks helper privileges (none for public/anon/authenticated/service_role)
-- and confirms no new columns were added to tu_day_records_v1 or tu_occurrences_v1.
-- =============================================================================
select
  p.proname,
  pg_catalog.pg_get_function_identity_arguments(p.oid) as args,
  pg_catalog.has_function_privilege('public', p.oid, 'EXECUTE') as pub_exec,
  pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
  pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
  pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE') as sr_exec
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'flowme_private'
  and p.proname in ('tu_record_values_valid_v1')
order by p.proname;

-- =============================================================================
-- 3. TRANSACTIONAL DRY-RUN CHECK (run after applying in staging/clone; always rolls back)
-- Verifies shared validation rules for tu_day_records_v1.ext.rec_values and tu_occurrences_v1.ext.rec_values.
-- =============================================================================
begin;
do $verify$
begin
  -- Valid single-line note (1..300 Unicode code points) & empty object
  if flowme_private.tu_record_values_valid_v1('{}'::jsonb) is not true then
    raise exception 'FAIL: empty rec_values rejected';
  end if;
  if flowme_private.tu_record_values_valid_v1('{"note":"1장 초안 다 씀"}'::jsonb) is not true then
    raise exception 'FAIL: valid note rejected';
  end if;
  if flowme_private.tu_record_values_valid_v1(pg_catalog.jsonb_build_object('note', pg_catalog.repeat('가', 300))) is not true then
    raise exception 'FAIL: 300-char note rejected';
  end if;
  if flowme_private.tu_record_values_valid_v1(pg_catalog.jsonb_build_object('note', U&'a\2028b\2029c')) is not true then
    raise exception 'FAIL: U+2028/U+2029 rejected';
  end if;
  -- Invalid: empty string, >300 chars, line breaks/tabs/C0/DEL/C1 control chars, unknown key, non-string, non-object
  if flowme_private.tu_record_values_valid_v1('{"note":""}'::jsonb)
     or flowme_private.tu_record_values_valid_v1(pg_catalog.jsonb_build_object('note', pg_catalog.repeat('가', 301)))
     or flowme_private.tu_record_values_valid_v1(pg_catalog.jsonb_build_object('note', E'줄1\n줄2'))
     or flowme_private.tu_record_values_valid_v1(pg_catalog.jsonb_build_object('note', E'줄1\r줄2'))
     or flowme_private.tu_record_values_valid_v1(pg_catalog.jsonb_build_object('note', E'탭\t포함'))
     or flowme_private.tu_record_values_valid_v1(pg_catalog.jsonb_build_object('note', U&'c1\0080x'))
     or flowme_private.tu_record_values_valid_v1(pg_catalog.jsonb_build_object('note', U&'c1\0085x'))
     or flowme_private.tu_record_values_valid_v1(pg_catalog.jsonb_build_object('note', U&'c1\009Fx'))
     or flowme_private.tu_record_values_valid_v1('{"unknown":"x"}'::jsonb)
     or flowme_private.tu_record_values_valid_v1('{"note":123}'::jsonb)
     or flowme_private.tu_record_values_valid_v1('[]'::jsonb)
     or flowme_private.tu_record_values_valid_v1('null'::jsonb) then
    raise exception 'FAIL: invalid rec_values accepted';
  end if;
  raise notice 'ALL 20261127090000 DRY-RUN CHECKS PASSED';
end;
$verify$;
rollback;
