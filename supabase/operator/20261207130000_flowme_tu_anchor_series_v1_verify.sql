-- 고침 전 단계 검사 (stage check before 20261208120000_flowme_tu_fix1_v1).
-- Read-only post-apply verification of 20261207130000_flowme_tu_anchor_series_v1. Changes nothing. Run it right after this migration
-- and before the fix, the next step of the one SQL line (alarm 00→01→02 → this → fix). The fix makes tu_apply_v1 and
-- tu_apply_v2 one shared body, so the two md5s pinned here for them stop holding once it is applied: this file then stops
-- with STAGE_PASSED, and the final state (this migration's functions, md5s, ACL, RLS and its 5 guard triggers
-- included) is checked by supabase/operator/20261208120000_flowme_tu_fix1_v1_verify.sql.
begin read only;
set local search_path=pg_catalog;
do $stage$
begin
  if to_regprocedure('flowme_private.tu_apply_internal_v1(text,text,boolean)') is not null then
    raise exception 'STAGE_PASSED: 20261208120000_flowme_tu_fix1_v1 is applied; this stage check no longer applies. Run supabase/operator/20261208120000_flowme_tu_fix1_v1_verify.sql (final state)';
  end if;
end;
$stage$;
do $guard$
declare r record; got text;
begin
  for r in select * from (values
      ('tu_apply_v1(text,text)','cb2fe1b028064d343dfa982f2040fd77'),
      ('tu_pull_v1(bigint,integer)','405cb4e12052be95ba9be1d812fe9770'),
      ('tu_page_internal_v1(bigint,bigint,integer,boolean)','5822ead5975edf3ebd6db5a58ff106ad'),
      ('tu_backup_document_v1()','9c9a0dd1fae9db38acb3f063e2a695dc'),
      ('tu_backup_v1()','a4d3d84c0734084b7fa613c372de6253'),
      ('tu_flow_publish_v1(text,text)','b822a4a8ecb0efac2f98649b5a0e68f6'),
      ('tu_flow_read_v1(text,text,text)','fa9c54001ed84d601da0a6d818568b5e'),
      ('tu_anchor_series_guard_v1()','17d640bbc46c5e1f4a8823c1bcb69e8a'),
      ('tu_anchor_series_op_v1(jsonb,jsonb)','86a0d5956d8beb0a868250c433cd27d9'),
      ('tu_operation_internal_v2(jsonb,jsonb)','b4a3b6efce159b007ae2c66178e773f4'),
      ('tu_page_internal_v2(bigint,bigint,integer,boolean)','cb64ad2763a201d3b2f8ba7824e54f60'),
      ('tu_pull_v2(bigint,integer)','e2a802e19aee451b12a6b5f703aa8e11'),
      ('tu_apply_v2(text,text)','b798c3baf087775102f69d4ed8f6854b'),
      ('tu_backup_document_v2()','a6f5302911f1dbdfbd33b648da08ed01'),
      ('tu_backup_v2()','986a2808cd9124228b91f440e0673b3a'),
      ('tu_flow_publish_v2(text,text)','0b8732d60220da4d560e29013c425b5b'),
      ('tu_flow_read_v2(text,text,text)','31633932820d8286d55fa4e1dd5b0689')
    ) v(signature,want) loop
    select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if got is distinct from r.want then
      raise exception 'BASE_CHANGED % expected % got %',r.signature,r.want,got;
    end if;
  end loop;
  for r in select * from (values
      ('flowme_tu_pull_v2(bigint,integer)','cad44c80a82fb0bb3776c520de635e87'),
      ('flowme_tu_apply_v2(text,text)','43ae2e14b28cdb07d3391675a6130d8f'),
      ('flowme_tu_backup_v2()','24ac286936a8a729e434f19a22add456'),
      ('flowme_tu_flow_publish_v2(text,text)','686b2225eb84315c972e5e859b834df4'),
      ('flowme_tu_flow_read_v2(text,text,text)','c904f9f0f602ef5f7ac2365bd871ffe9')
    ) v(signature,want) loop
    select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('public.'||r.signature);
    if got is distinct from r.want then
      raise exception 'BASE_CHANGED public.% expected % got %',r.signature,r.want,got;
    end if;
  end loop;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_account_clear_v1()');
  if got is null or got not in ('645453af51ad52c144485fba3aa76e07','cc4eb79b093e8570ee0561474e17771d') then
    raise exception 'BASE_CHANGED tu_account_clear_v1() expected 645453af51ad52c144485fba3aa76e07 or cc4eb79b093e8570ee0561474e17771d got %',got;
  end if;
end;
$guard$;
do $acl$
begin
  if exists(select from (values ('anon'),('authenticated'),('service_role')) actor(role_name)
       where has_function_privilege(actor.role_name,'flowme_private.tu_anchor_series_op_v1(jsonb,jsonb)','execute')
          or has_function_privilege(actor.role_name,'flowme_private.tu_operation_internal_v2(jsonb,jsonb)','execute')
          or has_function_privilege(actor.role_name,'flowme_private.tu_page_internal_v2(bigint,bigint,integer,boolean)','execute')
          or has_function_privilege(actor.role_name,'flowme_private.tu_backup_document_v2()','execute')
          or has_function_privilege(actor.role_name,'flowme_private.tu_anchor_series_guard_v1()','execute')
          or has_table_privilege(actor.role_name,'flowme_private.tu_anchor_series_v1','select')
          or has_table_privilege(actor.role_name,'flowme_private.tu_anchor_series_v1','insert')
          or has_table_privilege(actor.role_name,'flowme_private.tu_anchor_series_v1','update')) then
    raise exception 'ANCHOR_SERIES_ACL_CHANGED internal';
  end if;
  if exists(select from (values ('anon'),('service_role')) actor(role_name)
       where has_function_privilege(actor.role_name,'flowme_private.tu_pull_v2(bigint,integer)','execute')
          or has_function_privilege(actor.role_name,'flowme_private.tu_apply_v2(text,text)','execute')
          or has_function_privilege(actor.role_name,'flowme_private.tu_backup_v2()','execute')
          or has_function_privilege(actor.role_name,'flowme_private.tu_flow_publish_v2(text,text)','execute')
          or has_function_privilege(actor.role_name,'flowme_private.tu_flow_read_v2(text,text,text)','execute')
          or has_function_privilege(actor.role_name,'public.flowme_tu_pull_v2(bigint,integer)','execute')
          or has_function_privilege(actor.role_name,'public.flowme_tu_apply_v2(text,text)','execute')
          or has_function_privilege(actor.role_name,'public.flowme_tu_backup_v2()','execute')
          or has_function_privilege(actor.role_name,'public.flowme_tu_flow_publish_v2(text,text)','execute')
          or has_function_privilege(actor.role_name,'public.flowme_tu_flow_read_v2(text,text,text)','execute')) then
    raise exception 'ANCHOR_SERIES_ACL_CHANGED entry';
  end if;
  if not (has_function_privilege('authenticated','flowme_private.tu_pull_v2(bigint,integer)','execute')
      and has_function_privilege('authenticated','flowme_private.tu_apply_v2(text,text)','execute')
      and has_function_privilege('authenticated','flowme_private.tu_backup_v2()','execute')
      and has_function_privilege('authenticated','flowme_private.tu_flow_publish_v2(text,text)','execute')
      and has_function_privilege('authenticated','flowme_private.tu_flow_read_v2(text,text,text)','execute')
      and has_function_privilege('authenticated','public.flowme_tu_pull_v2(bigint,integer)','execute')
      and has_function_privilege('authenticated','public.flowme_tu_apply_v2(text,text)','execute')
      and has_function_privilege('authenticated','public.flowme_tu_backup_v2()','execute')
      and has_function_privilege('authenticated','public.flowme_tu_flow_publish_v2(text,text)','execute')
      and has_function_privilege('authenticated','public.flowme_tu_flow_read_v2(text,text,text)','execute')) then
    raise exception 'ANCHOR_SERIES_ACL_MISSING authenticated';
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid='flowme_private.tu_anchor_series_v1'::regclass) then
    raise exception 'ANCHOR_SERIES_RLS_OFF';
  end if;
  -- r5 rule 1: the 5 guard triggers are there and fire on ordinary writes (r5b, Codex r5 P1 3: 'O' or
  -- 'A'; a replica-only 'R' or a disabled 'D' one does not count).
  if (select count(*) from pg_trigger g join pg_class c on c.oid=g.tgrelid join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='flowme_private' and not g.tgisinternal and g.tgenabled in ('O','A')
        and g.tgfoid=to_regprocedure('flowme_private.tu_anchor_series_guard_v1()')
        and (c.relname,g.tgname) in (('tu_anchor_series_v1','tu_anchor_series_guard_v1'),('tu_folders_v1','tu_anchor_series_guard_trash_v1'),('tu_folders_v1','tu_anchor_series_guard_purge_v1'),('tu_tasks_v1','tu_anchor_series_guard_trash_v1'),('tu_tasks_v1','tu_anchor_series_guard_purge_v1')))<>5 then
    raise exception 'ANCHOR_SERIES_GUARD_MISSING';
  end if;
end;
$acl$;
-- How many series exist (0 until FLOWME_TU_SERIES_WRITE is turned on).
select count(*) as series, count(*) filter (where deleted_at is null) as live_series,
  count(*) filter (where deleted_at is null and projection_id is null) as waiting from flowme_private.tu_anchor_series_v1;
rollback;
