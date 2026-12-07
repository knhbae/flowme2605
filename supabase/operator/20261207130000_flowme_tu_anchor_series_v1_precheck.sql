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
    ('tu_flow_read_v1(text,text,text)','fa9c54001ed84d601da0a6d818568b5e','fa9c54001ed84d601da0a6d818568b5e'),
    ('tu_anchor_series_guard_v1()','','17d640bbc46c5e1f4a8823c1bcb69e8a'),
    ('tu_anchor_series_op_v1(jsonb,jsonb)','','86a0d5956d8beb0a868250c433cd27d9'),
    ('tu_operation_internal_v2(jsonb,jsonb)','','b4a3b6efce159b007ae2c66178e773f4'),
    ('tu_page_internal_v2(bigint,bigint,integer,boolean)','','cb64ad2763a201d3b2f8ba7824e54f60'),
    ('tu_pull_v2(bigint,integer)','','e2a802e19aee451b12a6b5f703aa8e11'),
    ('tu_apply_v2(text,text)','','b798c3baf087775102f69d4ed8f6854b'),
    ('tu_backup_document_v2()','','a6f5302911f1dbdfbd33b648da08ed01'),
    ('tu_backup_v2()','','986a2808cd9124228b91f440e0673b3a'),
    ('tu_flow_publish_v2(text,text)','','0b8732d60220da4d560e29013c425b5b'),
    ('tu_flow_read_v2(text,text,text)','','31633932820d8286d55fa4e1dd5b0689')
  ) v(signature,base_md5,applied_md5)
  left join lateral (select md5(replace(p.prosrc,E'\r','')) as got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||v.signature)) g on true
union all
-- Codex r2: one line for tu_account_clear_v1, the state its body matches (with or without the alarm bundle's 03 first).
select 'tu_account_clear_v1()',
       case got when '2d59b4fad4cf3330c85e4b3e1646c485' then 'BASE' when 'dc133fcfb20ccf9932efb49178136188' then 'BASE (alarm 03 first)'
         when '645453af51ad52c144485fba3aa76e07' then 'APPLIED' when 'cc4eb79b093e8570ee0561474e17771d' then 'APPLIED (alarm 03 first)' else 'CHANGED' end || '|' || coalesce(got,'-')
  from (select (select md5(replace(p.prosrc,E'\r','')) from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_account_clear_v1()')) as got) g
 order by 1;
select to_regclass('flowme_private.tu_anchor_series_v1') is not null as table_exists;
rollback;
