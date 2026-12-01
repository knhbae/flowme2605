-- Read-only precheck for 20261202100000_flowme_tu_links_v1. Changes nothing. Prints PASS_BASE|<md5> before apply (PASS_APPLIED| after).
begin read only;
set local search_path=pg_catalog;
select case md5(replace(p.prosrc,E'\r',''))
         when 'd2bfa75c8ec533b1e5b8e585de0d55a0' then 'PASS_BASE|'
         when '25a0de5d0a3a8ade3ab9e47235e21e1a' then 'PASS_APPLIED|'
         else 'BASE_CHANGED|' end || md5(replace(p.prosrc,E'\r',''))
  from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_own_values_valid_v1(jsonb,boolean)');
rollback;
