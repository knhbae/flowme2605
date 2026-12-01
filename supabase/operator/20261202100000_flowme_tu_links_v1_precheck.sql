-- Read-only precheck for 20261202100000_flowme_tu_links_v1. Changes nothing. Prints one line per function: PASS_BASE|<md5> before apply,
-- PASS_APPLIED|<md5> after.
begin read only;
set local search_path=pg_catalog;
select 'tu_own_values_valid_v1(jsonb,boolean)|' || case md5(replace(p.prosrc,E'\r',''))
         when 'd2bfa75c8ec533b1e5b8e585de0d55a0' then 'PASS_BASE|'
         when '2848a3bc176d977453907088bfb01584' then 'PASS_APPLIED|'
         else 'BASE_CHANGED|' end || md5(replace(p.prosrc,E'\r',''))
  from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_own_values_valid_v1(jsonb,boolean)');
select 'tu_repeat_valid_stage3(jsonb)|' || case md5(replace(p.prosrc,E'\r',''))
         when '1ace018136c2310fedd35f06245341a4' then 'PASS_BASE|'
         when '33a759672db97eeccfe93cbf3e0e1b02' then 'PASS_APPLIED|'
         else 'BASE_CHANGED|' end || md5(replace(p.prosrc,E'\r',''))
  from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_repeat_valid_stage3(jsonb)');
rollback;
