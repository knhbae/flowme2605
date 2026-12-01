-- Read-only precheck for 20261202110000_flowme_tu_time_blocks_v1. Changes nothing. One line per function: BASE (before apply), APPLIED, ABSENT or CHANGED.
begin read only;
set local search_path=pg_catalog;
select v.signature,
       case when got is null and v.base_md5='' then 'ABSENT' when got=v.base_md5 then 'BASE' when got=v.applied_md5 then 'APPLIED' else 'CHANGED' end
         || '|' || coalesce(got,'-') as state
  from (values
    ('tu_operation_internal_v1(jsonb,jsonb)','e305e90d1851a9bd572d67a0d070a363','df04b02ca482f8f34a9e7a9aa4360e64'),
    ('tu_account_clear_v1()','16ab22700b43120524a1592f561fef1a','2d59b4fad4cf3330c85e4b3e1646c485'),
    ('tu_page_internal_v1(bigint,bigint,integer,boolean)','8ad8f4846a787c7a38661154cba44cad','5822ead5975edf3ebd6db5a58ff106ad'),
    ('tu_backup_document_v1()','56b20db4653e67ac99c58117453e9e55','9c9a0dd1fae9db38acb3f063e2a695dc'),
    ('tu_time_block_op_v1(jsonb,jsonb)','','187d1769e40eb8b2d82b1b60342dbe05')
  ) v(signature,base_md5,applied_md5)
  left join lateral (select md5(replace(p.prosrc,E'\r','')) as got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||v.signature)) g on true
 order by 1;
select to_regclass('flowme_private.tu_time_blocks_v1') is not null as table_exists;
rollback;
