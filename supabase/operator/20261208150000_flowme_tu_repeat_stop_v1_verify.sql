-- Read-only post-apply verification of 20261208150000_flowme_tu_repeat_stop_v1: the final state of the next15 SQL line and this step together (the
-- fix _verify, 20261208120000_flowme_tu_fix1_v1_verify.sql, stops with NOT_APPLIED on tu_apply_internal_v1 once this is applied; this replaces it).
-- Changes nothing.
begin read only;
set local search_path=pg_catalog;
do $guard$
declare r record; got text;
begin
  for r in select * from (values
      ('tu_pull_v1(bigint,integer)','405cb4e12052be95ba9be1d812fe9770'),
      ('tu_page_internal_v1(bigint,bigint,integer,boolean)','5822ead5975edf3ebd6db5a58ff106ad'),
      ('tu_backup_document_v1()','9c9a0dd1fae9db38acb3f063e2a695dc'),
      ('tu_backup_v1()','a4d3d84c0734084b7fa613c372de6253'),
      ('tu_flow_publish_v1(text,text)','1056e27d4b643bbff96265a980f7869a'),
      ('tu_flow_read_v1(text,text,text)','fa9c54001ed84d601da0a6d818568b5e'),
      ('tu_anchor_series_guard_v1()','17d640bbc46c5e1f4a8823c1bcb69e8a'),
      ('tu_anchor_series_op_v1(jsonb,jsonb)','059e7b3f44f7f4619841100b44032ed9'),
      ('tu_operation_internal_v2(jsonb,jsonb)','b4a3b6efce159b007ae2c66178e773f4'),
      ('tu_page_internal_v2(bigint,bigint,integer,boolean)','cb64ad2763a201d3b2f8ba7824e54f60'),
      ('tu_pull_v2(bigint,integer)','e2a802e19aee451b12a6b5f703aa8e11'),
      ('tu_backup_document_v2()','a6f5302911f1dbdfbd33b648da08ed01'),
      ('tu_backup_v2()','986a2808cd9124228b91f440e0673b3a'),
      ('tu_flow_publish_v2(text,text)','56ff67a4e2954fd32dc3fe3fceda222b'),
      ('tu_flow_read_v2(text,text,text)','31633932820d8286d55fa4e1dd5b0689'),
      ('tu_time_block_op_v1(jsonb,jsonb)','0b63df1f43d6e8e0f8fbc67cdd440fda'),
      ('tu_apply_internal_v1(text,text,boolean)','fe00f0f1a61ec75f111b7f68f7830915'),
      ('tu_apply_v1(text,text)','b19082f2afa4f844e96fc2b6c1755188'),
      ('tu_apply_v2(text,text)','27af2be32d5309f39ffbf7857aa58ab0'),
      ('tu_operation_internal_v1(jsonb,jsonb)','df04b02ca482f8f34a9e7a9aa4360e64'),
      ('tu_dispatch_stage3(jsonb,jsonb)','6904f43bf34e4d7805321f6cddec379c')
    ) v(signature,want) loop
    select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if got is distinct from r.want then
      raise exception 'NOT_APPLIED % expected % got %',r.signature,r.want,got;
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
      raise exception 'NOT_APPLIED public.% expected % got %',r.signature,r.want,got;
    end if;
  end loop;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_account_clear_v1()');
  if got is null or got not in ('645453af51ad52c144485fba3aa76e07','cc4eb79b093e8570ee0561474e17771d') then
    raise exception 'NOT_APPLIED tu_account_clear_v1() expected 645453af51ad52c144485fba3aa76e07 or cc4eb79b093e8570ee0561474e17771d (alarm 03 applied) got %',got;
  end if;
end;
$guard$;
do $owner$
begin
  if (select count(distinct p.proowner) from pg_proc p where p.oid in (to_regprocedure('flowme_private.tu_apply_internal_v1(text,text,boolean)'),
      to_regprocedure('flowme_private.tu_apply_v1(text,text)'),to_regprocedure('flowme_private.tu_apply_v2(text,text)')))<>1 then
    raise exception 'APPLY_OWNER_DIFFERS: tu_apply_v1, tu_apply_v2 and tu_apply_internal_v1(text,text,boolean) need one owner';
  end if;
end;
$owner$;
do $apply_acl$
begin
  if exists(select from (values ('anon'),('authenticated'),('service_role')) actor(role_name)
       where has_function_privilege(actor.role_name,'flowme_private.tu_time_block_op_v1(jsonb,jsonb)','execute')
          or has_function_privilege(actor.role_name,'flowme_private.tu_apply_internal_v1(text,text,boolean)','execute')) then
    raise exception 'APPLY_ACL_CHANGED internal';
  end if;
  if has_function_privilege('anon','flowme_private.tu_apply_v1(text,text)','execute')
     or not has_function_privilege('authenticated','flowme_private.tu_apply_v1(text,text)','execute') then
    raise exception 'APPLY_ACL_CHANGED tu_apply_v1';
  end if;
end;
$apply_acl$;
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
-- Deletes the server stopped instead (a repeat holding a record) and deletes that went to the trash, the last 7 days.
select count(*) filter (where kind='repeat.delete' and effect ? 'stopped') as stopped_deletes,
       count(*) filter (where kind='repeat.delete' and result='applied' and not (effect ? 'stopped')) as trashed_deletes,
       count(*) filter (where kind='stage3.undo' and result='kept-other') as undo_kept
  from flowme_private.tu_ops_v1 where server_at > now() - interval '7 days';
-- Repeats in the trash that hold a record (the same three records; from before this step): 휴지통 비우기 brings each back
-- stopped when it reaches it, 30 days after its delete.
select count(*) as trashed_with_records from flowme_private.tu_repeats_v1 r
  where r.deleted_at is not null and (exists(select 1 from flowme_private.tu_occurrences_v1 o where o.owner_id=r.owner_id and o.repeat_id=r.id and o.deleted_at is null)
    or exists(select 1 from flowme_private.tu_record_notes_v1 n where n.owner_id=r.owner_id and n.target_type='repeat' and n.target_id=r.id and n.deleted_at is null)
    or exists(select 1 from flowme_private.tu_time_blocks_v1 k where k.owner_id=r.owner_id and k.target_type='repeat' and k.target_id=r.id and k.deleted_at is null));
-- r3, r4: tasks a Flow plan sent to the trash (빼기, or a step made a repeat again) while their tree holds a record (from
-- before this step): 휴지통 비우기 brings each back, the same id, 30 days after its delete.
select count(*) as flow_trashed_with_records from flowme_private.tu_tasks_v1 t
  where t.deleted_at is not null and (t.delete_batch like 'flow-omit-%' or t.delete_batch like 'flow-promote-%') and exists(with recursive tree(id) as (select t.id
        union select u.id from flowme_private.tu_tasks_v1 u join tree on u.parent_id=tree.id where u.owner_id=t.owner_id)
      select 1 from tree where (exists(select 1 from flowme_private.tu_day_records_v1 o where o.owner_id=t.owner_id and o.task_id=tree.id and o.deleted_at is null)
        or exists(select 1 from flowme_private.tu_record_notes_v1 n where n.owner_id=t.owner_id and n.target_type='task' and n.target_id=tree.id and n.deleted_at is null)
        or exists(select 1 from flowme_private.tu_time_blocks_v1 k where k.owner_id=t.owner_id and k.target_type='task' and k.target_id=tree.id and k.deleted_at is null)));
-- r5: live tasks under a task in the trash (a sub-task that came after its parent's delete, or one older rules left):
-- 휴지통 비우기 takes each off its parent, into its folder, when it reaches that parent.
select count(*) as live_under_trash from flowme_private.tu_tasks_v1 t
  join flowme_private.tu_tasks_v1 p on p.owner_id=t.owner_id and p.id=t.parent_id
  where t.deleted_at is null and p.deleted_at is not null;
rollback;
