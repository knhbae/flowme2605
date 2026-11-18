-- Run immediately before the rehearsal in the same role and database.
-- Catalog snapshot only. An INSERT trigger's effects require separate inspection.
begin read only;
with
target_names(schema_name, table_name) as (values
  ('flowme_private','alpha_command_signing_keys_v1'), ('flowme_private','alpha_social_state_v1'),
  ('public','flowme_alpha_accounts'), ('auth','users'), ('auth','sessions'), ('flowme_private','tu_accounts_v1')
),
targets as (
  select t.*, t.schema_name || '.' || t.table_name as qualified_name,
    n.oid as schema_oid, c.oid as table_oid, c.relowner
  from target_names t
  left join pg_catalog.pg_namespace n on n.nspname=t.schema_name
  left join pg_catalog.pg_class c on c.relnamespace=n.oid and c.relname=t.table_name and c.relkind in ('r','p')
),
roles as (
  select r.rolbypassrls, r.rolsuper,
    pg_catalog.pg_has_role(current_user, a.oid, 'MEMBER') as authenticated_member,
    pg_catalog.pg_has_role(session_user, a.oid,
      case when current_setting('server_version_num')::int >= 160000 then 'SET' else 'MEMBER' end
    ) as can_set_authenticated
  from pg_catalog.pg_roles r left join pg_catalog.pg_roles a on a.rolname='authenticated'
  where r.rolname=current_user
),
rename_checks as (
  select qualified_name, pg_catalog.pg_get_userbyid(relowner) as table_owner,
    relowner=current_user::regrole::oid as direct_owner,
    pg_catalog.pg_has_role(current_user,relowner,'USAGE') as effective_owner,
    pg_catalog.has_schema_privilege(schema_oid,'USAGE') and
      pg_catalog.has_schema_privilege(schema_oid,'CREATE') as can_use_and_create_in_schema
  from targets where table_name in ('alpha_command_signing_keys_v1','alpha_social_state_v1')
),
insert_checks as (
  select t.qualified_name, pg_catalog.has_table_privilege(t.table_oid,'INSERT') as table_insert,
    pg_catalog.has_schema_privilege(t.schema_oid,'USAGE') as schema_usage,
    (select bool_and(coalesce(pg_catalog.has_column_privilege(t.table_oid,a.attnum,'INSERT'),false))
     from unnest(case t.table_name when 'users' then array['id'] else array['id','user_id'] end) as col(name)
     left join pg_catalog.pg_attribute a on a.attrelid=t.table_oid and a.attname=col.name and not a.attisdropped
    ) as fixture_columns_insert
  from targets t where t.schema_name='auth'
),
triggers as (
  select t.qualified_name, g.tgname as trigger_name, g.tgenabled as enabled_mode, g.tgisinternal as internal,
    (g.tgtype::int & 4) <> 0 as fires_on_insert, pn.nspname || '.' || p.proname as function_name
  from targets t join pg_catalog.pg_trigger g on g.tgrelid=t.table_oid
  join pg_catalog.pg_proc p on p.oid=g.tgfoid join pg_catalog.pg_namespace pn on pn.oid=p.pronamespace
  where t.qualified_name in ('auth.users','public.flowme_alpha_accounts')
),
lock_checks as (
  select t.qualified_name,
    count(distinct l.pid) filter (where l.granted and a.xact_start <= statement_timestamp()-interval '30 seconds') as known_long_holders,
    coalesce(bool_or(l.granted and a.xact_start is null),false) as holder_age_unknown,
    count(*) filter (where not l.granted) as queued_locks
  from targets t
  left join pg_catalog.pg_locks l on l.relation=t.table_oid and l.locktype='relation'
    and l.database=(select d.oid from pg_catalog.pg_database d where d.datname=current_database())
    and l.pid is distinct from pg_backend_pid()
  left join pg_catalog.pg_stat_activity a on a.pid=l.pid
  group by t.qualified_name
)
select jsonb_build_object(
  'scope','Requested catalog and lock checks at statement start; transaction age may be hidden. No sign-off on trigger effects or future lock acquisition.',
  'execution_role',current_user, 'session_role',session_user, 'roles',to_jsonb(roles),
  'missing_tables',coalesce((select jsonb_agg(qualified_name order by qualified_name) from targets where table_oid is null),'[]'::jsonb),
  'rename_checks',(select jsonb_agg(to_jsonb(c) order by qualified_name) from rename_checks c),
  'signed_path_privileges',case when (select bool_and(coalesce(effective_owner and can_use_and_create_in_schema,false)) from rename_checks)
    then 'CAN_ATTEMPT_ISOLATION' else 'CANNOT_ISOLATE' end,
  'auth_insert_checks',(select jsonb_agg(to_jsonb(c) order by qualified_name) from insert_checks c),
  'trigger_tables',jsonb_build_array('auth.users','public.flowme_alpha_accounts'),
  'triggers',coalesce((select jsonb_agg(to_jsonb(g) order by qualified_name,trigger_name) from triggers g),'[]'::jsonb),
  'long_transaction_threshold_seconds',30,
  'relation_locks',(select jsonb_agg(to_jsonb(c) order by qualified_name) from lock_checks c),
  'status',case
    when exists(select 1 from targets where table_oid is null) then 'MISSING_TABLE'
    when not (rolsuper or rolbypassrls) or can_set_authenticated is not true
      or exists(select 1 from insert_checks where (schema_usage and fixture_columns_insert) is not true) then 'MISSING_REQUIRED_PRIVILEGE'
    when exists(select 1 from lock_checks where known_long_holders>0 or queued_locks>0) then 'LOCK_REVIEW'
    when exists(select 1 from lock_checks where holder_age_unknown) then 'LOCK_AGE_UNKNOWN'
    when exists(select 1 from triggers where not internal and fires_on_insert and enabled_mode in ('O','A')) then 'REVIEW_INSERT_TRIGGERS'
    when exists(select 1 from rename_checks where (effective_owner and can_use_and_create_in_schema) is not true) then 'SIGNED_PATH_PRIVILEGE_LIMIT'
    else 'CHECKED_METADATA_CLEAR' end
) as rehearsal_precheck
from roles;
rollback;
