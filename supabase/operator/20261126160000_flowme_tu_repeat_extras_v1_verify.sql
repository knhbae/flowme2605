-- Dry-run & verification queries for 20261126160000_flowme_tu_repeat_extras_v1.sql
-- Safe to run in SQL Editor: Sections 1 & 2 are read-only; Section 3 runs inside BEGIN ... ROLLBACK.

-- =============================================================================
-- 1. PRE-APPLY BASELINE CHECK (run before applying 20261126160000)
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
  ('tu_goal_valid_v1',       '2014a2852e41de86351373fdda69ddfe', '5e4acdf78bb23579c103d94aba90fa07'),
  ('tu_value_internal_v1',   '982f974ea195e1c25e50c1b8a69f5b44', '09fdbfda30953370c0c92289e79d12bf'),
  ('tu_dispatch_stage3',     'b78f947f53664d7c034601702c9ff7ff', '25dd38209b311797ba0020bc5760665c'),
  ('tu_repeat_valid_stage3', '5d463276ef67768c51de5f43564d0bd8', '1ace018136c2310fedd35f06245341a4'),
  ('tu_write_stage3',        '4d0b20b51a33b6ef37cab80fd62402bf', 'cd69b18a289b7f55a2645fcff360aff9'),
  ('tu_backup_document_v1',  '39003259cba544674366f5e08a8c9cdc', 'f7ecd18cbae9292a8461f79c1494553d'),
  ('tu_flow_publish_v1',     '39a7de22c157a08df4b7d6f80236127a', '7c5f1d804c4d57b9189932abbb946c4e'),
  ('tu_page_internal_v1',    '5ebcfc7e60108255a9c581061471f065', '42e7458fdf09d849359da99357dea9e8'),
  ('tu_migration_rows_v1',   'fb1b697b3fed65e9bc11282152383752', '189c5bcbbdf91d385f7cda74ac88edc6'),
  ('tu_flow_read_v1',        '3e5758a6a3223ecae34071675f2c25aa', 'fa9c54001ed84d601da0a6d818568b5e'),
  ('tu_migration_fill_v1',   '820f7678775c7f73e82b41433b921304', 'f29bccb72289777dea11564717373c3c')
) as e(f, old_md5, new_md5)
left join pg_catalog.pg_proc p on p.proname = e.f
left join pg_catalog.pg_namespace n on n.oid = p.pronamespace and n.nspname = 'flowme_private'
where n.oid is not null or p.oid is null
order by e.f;

-- =============================================================================
-- 2. POST-APPLY VERIFICATION (run after applying 20261126160000)
-- Checks column definition, helper privileges (none for public/anon/authenticated/service_role),
-- and exact md5 of all 11 replaced functions.
-- =============================================================================
select
  a.attname as column_name,
  pg_catalog.format_type(a.atttypid, a.atttypmod) as data_type,
  a.attnotnull as not_null,
  pg_catalog.pg_get_expr(d.adbin, d.adrelid) as default_expr
from pg_catalog.pg_attribute a
left join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
where a.attrelid = 'flowme_private.tu_repeats_v1'::pg_catalog.regclass
  and a.attname = 'own_values'
  and not a.attisdropped;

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
  and p.proname in ('tu_own_values_valid_v1', 'tu_quiet_repeat_extras_v1', 'tu_repeats_own_values_default_v1')
order by p.proname;

select
  g.tgname as trigger_name,
  g.tgenabled as enabled
from pg_catalog.pg_trigger g
where g.tgrelid = 'flowme_private.tu_repeats_v1'::pg_catalog.regclass
  and g.tgname = 'tu_repeats_own_values_default_v1'
  and not g.tgisinternal;

-- =============================================================================
-- 3. TRANSACTIONAL DRY-RUN CHECK (run after applying in staging/clone; always rolls back)
-- Verifies shared validation rules for tasks, repeats, and occurrence overrides.
-- =============================================================================
begin;
do $verify$
declare
  base_repeat jsonb := '{"title":"운동","rule":{"freq":"daily"},"start_date":"2026-11-26","ends":{"kind":"none"}}'::jsonb;
  caught boolean;
begin
  -- Shared registry: valid extras accepted for both tasks (allow_goal=true) and repeats (allow_goal=false)
  if flowme_private.tu_own_values_valid_v1('{"place":"헬스장","cost":"1만원","supplies":"운동화","duration":"30분"}'::jsonb, false) is not true then
    raise exception 'FAIL: valid repeat extras rejected';
  end if;
  if flowme_private.tu_own_values_valid_v1('{"place":"헬스장","goal":{"target":8,"unit":"잔"}}'::jsonb, true) is not true then
    raise exception 'FAIL: valid task extras with goal rejected';
  end if;
  -- Repeats store goal in tu_repeats_v1.goal, so goal inside repeat own_values must be rejected
  if flowme_private.tu_own_values_valid_v1('{"goal":{"target":8,"unit":"잔"}}'::jsonb, false) is not false then
    raise exception 'FAIL: goal accepted in repeat own_values';
  end if;
  -- Invalid keys, empty text, >500 chars, non-strings, non-objects rejected equally for both
  if flowme_private.tu_own_values_valid_v1('{"room":"x"}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"room":"x"}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"place":""}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1(pg_catalog.jsonb_build_object('place', pg_catalog.repeat('가', 501)), false)
     or flowme_private.tu_own_values_valid_v1('{"cost":100}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('[]'::jsonb, true) then
    raise exception 'FAIL: invalid own_values accepted';
  end if;
  -- Task path byte-identical behavior
  if flowme_private.tu_value_internal_v1('extra', '{"own_values":null}'::jsonb) <> '{"own_values":null}'::jsonb then
    raise exception 'FAIL: task null own_values';
  end if;
  if flowme_private.tu_value_internal_v1('extra', '{"own_values":{"place":"집","goal":{"target":30,"unit":"분"}}}'::jsonb)
     <> '{"own_values":{"place":"집","goal":{"target":30,"unit":"분"}}}'::jsonb then
    raise exception 'FAIL: task valid own_values';
  end if;
  caught := false;
  begin
    perform flowme_private.tu_value_internal_v1('extra', '{"own_values":{"room":"x"}}'::jsonb);
  exception when sqlstate 'TU001' then caught := true;
  end;
  if not caught then raise exception 'FAIL: task unknown key did not raise TU001'; end if;
  -- Repeat validity check
  if flowme_private.tu_repeat_valid_stage3(base_repeat) is not true then
    raise exception 'FAIL: repeat without own_values rejected';
  end if;
  if flowme_private.tu_repeat_valid_stage3(base_repeat || '{"own_values":{"place":"공원","duration":"45분"}}'::jsonb) is not true then
    raise exception 'FAIL: repeat with valid own_values rejected';
  end if;
  if flowme_private.tu_repeat_valid_stage3(base_repeat || '{"own_values":{"room":"x"}}'::jsonb) is not false then
    raise exception 'FAIL: repeat with invalid own_values accepted';
  end if;
  if flowme_private.tu_repeat_valid_stage3(base_repeat || '{"own_values":{"goal":{"target":8,"unit":"잔"}}}'::jsonb) is not false then
    raise exception 'FAIL: repeat with goal inside own_values accepted';
  end if;
  -- Goal unit rejects leading/trailing NBSP (U+00A0) matching JS isGoal
  if flowme_private.tu_goal_valid_v1(pg_catalog.jsonb_build_object('target', 8, 'unit', E'\u00A0잔')) is not false then
    raise exception 'FAIL: NBSP leading goal.unit accepted';
  end if;
  -- Quiet helper
  if flowme_private.tu_quiet_repeat_extras_v1('{}'::jsonb) <> array['own_values']
     or flowme_private.tu_quiet_repeat_extras_v1('{"place":"집"}'::jsonb) <> '{}'::text[] then
    raise exception 'FAIL: tu_quiet_repeat_extras_v1 mismatch';
  end if;
  raise notice 'ALL 20261126160000 DRY-RUN CHECKS PASSED';
end;
$verify$;
rollback;
