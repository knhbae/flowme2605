-- Read-only precheck for 20261207130000_flowme_tu_anchor_series_v1. Changes nothing. One line per function: BASE (before apply), APPLIED, ABSENT or CHANGED.
-- The v1 lines must read BASE before and after (this migration copies them, never changes them).
begin read only;
set local search_path=pg_catalog;
select v.signature,
       case when got is null and v.base_md5='' then 'ABSENT' when got=v.base_md5 then 'BASE' when got=v.applied_md5 then 'APPLIED' else 'CHANGED' end
         || '|' || coalesce(got,'-') as state
  from (values
    ('tu_apply_v1(text,text)','cb2fe1b028064d343dfa982f2040fd77','cb2fe1b028064d343dfa982f2040fd77'),
    ('tu_pull_v1(bigint,integer)','405cb4e12052be95ba9be1d812fe9770','405cb4e12052be95ba9be1d812fe9770'),
    ('tu_page_internal_v1(bigint,bigint,integer,boolean)','5822ead5975edf3ebd6db5a58ff106ad','5822ead5975edf3ebd6db5a58ff106ad'),
    ('tu_backup_document_v1()','9c9a0dd1fae9db38acb3f063e2a695dc','9c9a0dd1fae9db38acb3f063e2a695dc'),
    ('tu_backup_v1()','a4d3d84c0734084b7fa613c372de6253','a4d3d84c0734084b7fa613c372de6253'),
    ('tu_flow_publish_v1(text,text)','b822a4a8ecb0efac2f98649b5a0e68f6','b822a4a8ecb0efac2f98649b5a0e68f6'),
    ('tu_anchor_series_op_v1(jsonb,jsonb)','','8b413380a487a085740a1a2eac9d7aea'),
    ('tu_operation_internal_v2(jsonb,jsonb)','','cd4b6fba8925a55a032cf78c0538e0f6'),
    ('tu_page_internal_v2(bigint,bigint,integer,boolean)','','cb64ad2763a201d3b2f8ba7824e54f60'),
    ('tu_pull_v2(bigint,integer)','','e2a802e19aee451b12a6b5f703aa8e11'),
    ('tu_apply_v2(text,text)','','b798c3baf087775102f69d4ed8f6854b'),
    ('tu_backup_document_v2()','','a6f5302911f1dbdfbd33b648da08ed01'),
    ('tu_backup_v2()','','986a2808cd9124228b91f440e0673b3a'),
    ('tu_flow_publish_v2(text,text)','','2a7657418087b6a9f202efedacdf4dca'),
    ('tu_account_clear_v1()','2d59b4fad4cf3330c85e4b3e1646c485','645453af51ad52c144485fba3aa76e07'),
    ('tu_account_clear_v1() [alarm 03 first]','dc133fcfb20ccf9932efb49178136188','cc4eb79b093e8570ee0561474e17771d')
  ) v(signature,base_md5,applied_md5)
  left join lateral (select md5(replace(p.prosrc,E'\r','')) as got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||split_part(v.signature,' ',1))) g on true
 order by 1;
select to_regclass('flowme_private.tu_anchor_series_v1') is not null as table_exists;
rollback;
