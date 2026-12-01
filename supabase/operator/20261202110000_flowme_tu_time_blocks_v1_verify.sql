-- Read-only post-apply verification of 20261202110000_flowme_tu_time_blocks_v1. Changes nothing.
begin read only;
set local search_path=pg_catalog;
do $guard$
declare r record; got text;
begin
  for r in select * from (values
      ('tu_operation_internal_v1(jsonb,jsonb)','df04b02ca482f8f34a9e7a9aa4360e64'),
      ('tu_account_clear_v1()','2d59b4fad4cf3330c85e4b3e1646c485'),
      ('tu_page_internal_v1(bigint,bigint,integer,boolean)','5822ead5975edf3ebd6db5a58ff106ad'),
      ('tu_backup_document_v1()','9c9a0dd1fae9db38acb3f063e2a695dc'),
      ('tu_time_block_op_v1(jsonb,jsonb)','187d1769e40eb8b2d82b1b60342dbe05')
    ) v(signature,applied_md5) loop
    select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if got is distinct from r.applied_md5 then
      raise exception 'BASE_CHANGED % expected % got %',r.signature,r.applied_md5,got;
    end if;
  end loop;
end;
$guard$;
do $acl$
begin
  if exists(select from (values ('anon'),('authenticated'),('service_role')) actor(role_name)
       where has_function_privilege(actor.role_name,'flowme_private.tu_time_block_op_v1(jsonb,jsonb)','execute')
          or has_table_privilege(actor.role_name,'flowme_private.tu_time_blocks_v1','select')
          or has_table_privilege(actor.role_name,'flowme_private.tu_time_blocks_v1','insert')) then
    raise exception 'TIME_BLOCKS_ACL_CHANGED';
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid='flowme_private.tu_time_blocks_v1'::regclass) then
    raise exception 'TIME_BLOCKS_RLS_OFF';
  end if;
end;
$acl$;
-- How many blocks exist (0 until the app's TIME_BLOCKS_WRITE is turned on).
select count(*) as time_blocks, count(*) filter (where deleted_at is null) as live_blocks from flowme_private.tu_time_blocks_v1;
rollback;
