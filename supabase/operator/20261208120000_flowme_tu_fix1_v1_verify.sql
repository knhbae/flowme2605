-- Read-only post-apply verification of 20261208120000_flowme_tu_fix1_v1. Changes nothing.
begin read only;
set local search_path=pg_catalog;
do $guard$
declare r record; got text;
begin
  for r in select * from (values
      ('tu_time_block_op_v1(jsonb,jsonb)','0b63df1f43d6e8e0f8fbc67cdd440fda'),
      ('tu_apply_v1(text,text)','0c4c509d832a90e1a5d1a45e20d64fbf')
    ) v(signature,applied_md5) loop
    select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if got is distinct from r.applied_md5 then
      raise exception 'NOT_APPLIED % expected % got %',r.signature,r.applied_md5,got;
    end if;
  end loop;
end;
$guard$;
do $acl$
begin
  if exists(select from (values ('anon'),('authenticated'),('service_role')) actor(role_name)
       where has_function_privilege(actor.role_name,'flowme_private.tu_time_block_op_v1(jsonb,jsonb)','execute')) then
    raise exception 'TIME_BLOCKS_ACL_CHANGED';
  end if;
  if has_function_privilege('anon','flowme_private.tu_apply_v1(text,text)','execute') then
    raise exception 'APPLY_ACL_CHANGED';
  end if;
end;
$acl$;
-- Emptyings kept since (the answer to a block.delete whose block had moved), and undo commands refused whole.
select count(*) filter (where kind='block.delete' and result='kept-other') as kept_blocks,
       count(*) filter (where kind='block.put' and payload ? 'base' and result='kept-other') as kept_restores,
       count(*) filter (where payload ? 'undoOf' and result='rejected' and effect->>'reason'='exists') as undo_refused
  from flowme_private.tu_ops_v1 where server_at > now() - interval '7 days';
rollback;
