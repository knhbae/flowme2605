-- DRAFT · next36. Catalog only. Do not call the counter during verification.
begin read only;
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
  if pin is null or (pin,rpc.provolatile) not in (('9a78652bd79de2ba3bdddac9ebcee2eb','s'),
                                                  ('00f6f32c6b5c85acc3ed5dd5fac0a01a','v'))
    or rpc.prorettype <> 'integer'::regtype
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

select case when provolatile='s' then 'READY_TO_APPLY' else 'APPLIED' end as status,
       md5(replace(prosrc,E'\r','')) as body_md5
from pg_proc where oid=to_regprocedure('public.flowme_tu_flow_importers_v1(text)');
rollback;
