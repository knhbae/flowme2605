-- DRAFT, not applied. Read-only precheck for 20261204100000_flowme_tu_batch_v14 (draft). Changes nothing.
-- Prints one line per function: PASS_BASE|<md5> before apply, PASS_APPLIED|<md5> after, BASE_CHANGED|<md5> when prod drifted
-- (then stop: the migration's guard would refuse anyway). Then the count of rows already holding a v1.4 key (all 0 before
-- FLOWME_TU_DATES_WRITE is on).
-- Base md5 values were computed from the repo bodies (\r removed):
--   tu_own_values_valid_v1  2848a3bc176d977453907088bfb01584  supabase/migrations/20261202100000_flowme_tu_links_v1.sql
--   tu_repeat_valid_stage3  33a759672db97eeccfe93cbf3e0e1b02  supabase/migrations/20261202100000_flowme_tu_links_v1.sql
--   tu_flow_project_v1      d6c7473e7f3094cf8a7912c119a5dc1c  supabase/migrations/20261124140000_flowme_tu_progress_v1.sql
--   tu_morning_rows_internal_v1 56ed447d875f6b51010b10a1cd5c2119  supabase/migrations/20261123090000_flowme_tu_morning_push_v1.sql
--   tu_folder_stage2        33660a00f6adc9b6d500b2243b741bde  supabase/migrations/20261118132420_flowme_tu_stage2.sql
--   tu_apply_v1             3c73a9c8bfc7db12531daed67a3c3793  supabase/migrations/20261118142210_flowme_tu_send_stop_v1.sql
-- Applied md5 values are this draft's bodies; re-pin them if the draft changes.
begin read only;
set local search_path=pg_catalog;
select 'tu_own_values_valid_v1(jsonb,boolean)|' || case md5(replace(p.prosrc,E'\r',''))
         when '2848a3bc176d977453907088bfb01584' then 'PASS_BASE|'
         when 'e5c6427e71a1fd7fefe9cef3bcaba460' then 'PASS_APPLIED|'
         else 'BASE_CHANGED|' end || md5(replace(p.prosrc,E'\r',''))
  from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_own_values_valid_v1(jsonb,boolean)');
select 'tu_repeat_valid_stage3(jsonb)|' || case md5(replace(p.prosrc,E'\r',''))
         when '33a759672db97eeccfe93cbf3e0e1b02' then 'PASS_BASE|'
         when '613a7628a6040ad51817590ca92294c0' then 'PASS_APPLIED|'
         else 'BASE_CHANGED|' end || md5(replace(p.prosrc,E'\r',''))
  from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_repeat_valid_stage3(jsonb)');
select 'tu_flow_project_v1(text,text)|' || case md5(replace(p.prosrc,E'\r',''))
         when 'd6c7473e7f3094cf8a7912c119a5dc1c' then 'PASS_BASE|'
         when '78b13227389f9fe434bac38c03062872' then 'PASS_APPLIED|'
         else 'BASE_CHANGED|' end || md5(replace(p.prosrc,E'\r',''))
  from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_flow_project_v1(text,text)');
select 'tu_morning_rows_internal_v1(uuid,date)|' || case md5(replace(p.prosrc,E'\r',''))
         when '56ed447d875f6b51010b10a1cd5c2119' then 'PASS_BASE|'
         when '89b07f59c3fdc28af52d04d4b3409d66' then 'PASS_APPLIED|'
         else 'BASE_CHANGED|' end || md5(replace(p.prosrc,E'\r',''))
  from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_morning_rows_internal_v1(uuid,date)');
select 'tu_folder_stage2(jsonb,jsonb)|' || case md5(replace(p.prosrc,E'\r',''))
         when '33660a00f6adc9b6d500b2243b741bde' then 'PASS_BASE|'
         when '770ff3ae051ba949b918de76c6b4d37a' then 'PASS_APPLIED|'
         else 'BASE_CHANGED|' end || md5(replace(p.prosrc,E'\r',''))
  from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_folder_stage2(jsonb,jsonb)');
select 'tu_apply_v1(text,text)|' || case md5(replace(p.prosrc,E'\r',''))
         when '3c73a9c8bfc7db12531daed67a3c3793' then 'PASS_BASE|'
         when 'cb2fe1b028064d343dfa982f2040fd77' then 'PASS_APPLIED|'
         else 'BASE_CHANGED|' end || md5(replace(p.prosrc,E'\r',''))
  from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_apply_v1(text,text)');
-- Folders already closed (closed_on set another way, e.g. a Flow import): closed_folders|N.
select 'closed_folders|' || count(*) from flowme_private.tu_folders_v1 f where f.closed_on is not null;
-- The links migration this one builds on must be in (its keys are part of the base body above).
select 'requires 20261202100000|' || case when md5(replace(p.prosrc,E'\r','')) in ('2848a3bc176d977453907088bfb01584','e5c6427e71a1fd7fefe9cef3bcaba460')
         then 'PASS' else 'MISSING' end
  from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_own_values_valid_v1(jsonb,boolean)');
-- Rows already holding a v1.4 key: base_rows|due_base_rows|milestone_rows|checks_rows|section_rows|repeat_rule_rows|version_rows.
select (select count(*) from flowme_private.tu_tasks_v1 t where t.own_values ? 'base')
       || '|' || (select count(*) from flowme_private.tu_tasks_v1 t where t.own_values ? 'due_base')
       || '|' || (select count(*) from flowme_private.tu_tasks_v1 t where t.own_values ? 'milestone')
       || '|' || (select count(*) from flowme_private.tu_tasks_v1 t where t.own_values ? 'checks')
       || '|' || (select count(*) from flowme_private.tu_tasks_v1 t where t.own_values ? 'section')
       || '|' || (select count(*) from flowme_private.tu_repeats_v1 r where r.rule ?| array['months','from','calendar'])
       || '|' || (select count(*) from flowme_private.tu_flow_versions_v1 v where v.ext ?| array['anchors','sections']) as v14_rows;
rollback;
