-- DRAFT · next36. Manual review only, after firstcut-switches. Run verify.sql separately before and after.
-- Outside the numbered migration sequence. No new tables, grants or changes to the first-cut switch.
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
set local statement_timeout='30s';

do $guard$
declare
  rpc pg_proc%rowtype;
  fn pg_proc%rowtype;
  dep record;
  pin text;
begin
  select * into rpc from pg_proc where oid=to_regprocedure('public.flowme_tu_flow_importers_v1(text)');
  pin := md5(replace(rpc.prosrc,E'\r',''));
  if pin is distinct from '9a78652bd79de2ba3bdddac9ebcee2eb'
    or rpc.provolatile <> 's' or rpc.prorettype <> 'integer'::regtype
    or not rpc.prosecdef or rpc.proconfig is distinct from array['search_path=""']
    or not has_function_privilege('anon',rpc.oid,'execute')
    or has_function_privilege('authenticated',rpc.oid,'execute')
    or has_function_privilege('service_role',rpc.oid,'execute')
    or exists(select from aclexplode(rpc.proacl) a where a.grantee<>rpc.proowner
              and (a.grantee<>'anon'::regrole or a.is_grantable))
  then raise exception 'HOLD importers body, settings or grants (%)',pin; end if;

  for dep in select * from (values
    ('flowme_private.tu_firstcut_flow_v1(text)','469e378e6cdaeb320fe41f9c952164e6',true),
    ('flowme_private.tu_flow_hit_v1(text,integer,interval)','547e63d400418ab8336b7361e0edfe8d',false),
    ('flowme_private.tu_flow_notes_public_v1(text)','39f2546421fbba51001cbf5bd8823a9a',true)
  ) d(sig,body,definer) loop
    select * into fn from pg_proc where oid=to_regprocedure(dep.sig);
    if not found or md5(replace(fn.prosrc,E'\r',''))<>dep.body
      or fn.proowner<>rpc.proowner or fn.prosecdef<>dep.definer
      or not coalesce(fn.proconfig @> array['search_path=""'],false)
      or exists(select from aclexplode(coalesce(fn.proacl,acldefault('f',fn.proowner))) a where a.grantee<>fn.proowner)
    then raise exception 'HOLD prerequisite %',dep.sig; end if;
  end loop;
  if not exists(select from pg_class where oid=to_regclass('flowme_private.tu_flow_rate_v1')
    and relowner=rpc.proowner and relrowsecurity and relforcerowsecurity)
  then raise exception 'HOLD rate table'; end if;
end $guard$;

-- The existing hit counter writes one row per Flow and minute. Never charge an ineligible Flow.
create or replace function public.flowme_tu_flow_importers_v1(flow_id text) returns integer
language plpgsql volatile security definer set search_path=''
as $count$
begin
  if flowme_private.tu_firstcut_flow_v1(flow_id) is not true then return null; end if;
  if flowme_private.tu_flow_hit_v1('imp:' || flow_id, 60, interval '1 minute') is not true then return null; end if;
  return (flowme_private.tu_flow_notes_public_v1(flow_id) #>> '{people,count}')::integer;
end;
$count$;

do $after$
begin
  if not exists(select from pg_proc where oid=to_regprocedure('public.flowme_tu_flow_importers_v1(text)')
    and md5(replace(prosrc,E'\r',''))='00f6f32c6b5c85acc3ed5dd5fac0a01a'
    and provolatile='v' and prosecdef and proconfig=array['search_path=""']
    and has_function_privilege('anon',oid,'execute')
    and not has_function_privilege('authenticated',oid,'execute')
    and not has_function_privilege('service_role',oid,'execute'))
  then raise exception 'HOLD importers after-check'; end if;
end $after$;

notify pgrst, 'reload schema';
commit;
