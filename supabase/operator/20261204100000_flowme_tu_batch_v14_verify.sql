-- DRAFT, not applied. Read-only post-apply verification of 20261204100000_flowme_tu_batch_v14 (draft). Changes nothing.
-- The answer lines below are written one call per line so an app test can read them back (the same way
-- model/new-fields.test.ts reads 20261202100000_flowme_tu_links_v1_verify.sql) and pin the app validators to them.
begin read only;
set local search_path=pg_catalog;
do $guard$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_own_values_valid_v1(jsonb,boolean)');
  if got is distinct from 'e5c6427e71a1fd7fefe9cef3bcaba460' then
    raise exception 'BASE_CHANGED tu_own_values_valid_v1(jsonb,boolean) expected e5c6427e71a1fd7fefe9cef3bcaba460 got %',got;
  end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_repeat_valid_stage3(jsonb)');
  if got is distinct from '613a7628a6040ad51817590ca92294c0' then
    raise exception 'BASE_CHANGED tu_repeat_valid_stage3(jsonb) expected 613a7628a6040ad51817590ca92294c0 got %',got;
  end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_flow_project_v1(text,text)');
  if got is distinct from '78b13227389f9fe434bac38c03062872' then
    raise exception 'BASE_CHANGED tu_flow_project_v1(text,text) expected 78b13227389f9fe434bac38c03062872 got %',got;
  end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_morning_rows_internal_v1(uuid,date)');
  if got is distinct from '89b07f59c3fdc28af52d04d4b3409d66' then
    raise exception 'BASE_CHANGED tu_morning_rows_internal_v1(uuid,date) expected 89b07f59c3fdc28af52d04d4b3409d66 got %',got;
  end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_folder_stage2(jsonb,jsonb)');
  if got is distinct from '770ff3ae051ba949b918de76c6b4d37a' then
    raise exception 'BASE_CHANGED tu_folder_stage2(jsonb,jsonb) expected 770ff3ae051ba949b918de76c6b4d37a got %',got;
  end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_apply_v1(text,text)');
  if got is distinct from 'cb2fe1b028064d343dfa982f2040fd77' then
    raise exception 'BASE_CHANGED tu_apply_v1(text,text) expected cb2fe1b028064d343dfa982f2040fd77 got %',got;
  end if;
end;
$guard$;
do $acl$
begin
  if exists(select from (values ('anon'),('authenticated'),('service_role')) actor(role_name)
       where has_function_privilege(actor.role_name,'flowme_private.tu_own_values_valid_v1(jsonb,boolean)','execute')
          or has_function_privilege(actor.role_name,'flowme_private.tu_repeat_valid_stage3(jsonb)','execute')
          or has_function_privilege(actor.role_name,'flowme_private.tu_flow_project_v1(text,text)','execute')
          or has_function_privilege(actor.role_name,'flowme_private.tu_morning_rows_internal_v1(uuid,date)','execute')
          or has_function_privilege(actor.role_name,'flowme_private.tu_folder_stage2(jsonb,jsonb)','execute')) then
    raise exception 'V14_ACL_CHANGED';
  end if;
  -- tu_apply_v1 keeps its own grants (20261118124746): authenticated may run it, anon and service_role may not.
  if not has_function_privilege('authenticated','flowme_private.tu_apply_v1(text,text)','execute')
     or has_function_privilege('anon','flowme_private.tu_apply_v1(text,text)','execute')
     or has_function_privilege('service_role','flowme_private.tu_apply_v1(text,text)','execute') then
    raise exception 'V14_APPLY_ACL_CHANGED';
  end if;
end;
$acl$;
-- D7: the same answers as the planned app validator (model/task-base.ts isTaskBase, task-extra isValidOwnValues).
do $answers$
begin
  if not flowme_private.tu_own_values_valid_v1('{"base":{"id":"task-m1","gap":{"months":0,"days":-14}}}'::jsonb, true)
     or not flowme_private.tu_own_values_valid_v1('{"base":{"id":"task-m1","gap":{"months":12,"days":-7}},"after":"task-p1","place":"집"}'::jsonb, true)
     or not flowme_private.tu_own_values_valid_v1('{"base":{"id":"task-m1","gap":{"months":0,"days":0}}}'::jsonb, true)
     or not flowme_private.tu_own_values_valid_v1('{"milestone":true}'::jsonb, true)
     or not flowme_private.tu_own_values_valid_v1('{"milestone":true,"base":{"id":"task-m1","gap":{"months":0,"days":0}}}'::jsonb, true)
     or not flowme_private.tu_own_values_valid_v1('{"due_base":{"id":"task-m1","gap":{"months":0,"days":-3}},"base":{"id":"task-m1","gap":{"months":0,"days":-30}}}'::jsonb, true)
     or not flowme_private.tu_own_values_valid_v1('{"base":{"id":"task-m1","gap":{"months":-1200,"days":36500}}}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"base":{"id":"task-m1","gap":{"months":0,"days":-14}}}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"milestone":true}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"due_base":{"id":"task-m1","gap":{"months":0,"days":1}}}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"milestone":false}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"milestone":"true"}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"base":{"id":"task-m1"}}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"base":{"id":"task-m1","gap":{"days":3}}}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"base":{"id":"task-m1","gap":{"months":0,"days":3,"weeks":1}}}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"base":{"id":"task-m1","gap":{"months":1.5,"days":0}}}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"base":{"id":"task-m1","gap":{"months":1201,"days":0}}}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"base":{"id":"task-m1","gap":{"months":0,"days":-36501}}}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"base":{"id":"task-m1","gap":{"months":"1","days":0}}}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"base":{"id":"","gap":{"months":0,"days":0}}}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"base":{"id":"   ","gap":{"months":0,"days":0}}}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"base":"task-m1"}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"base":{"id":"task-m1","gap":{"months":0,"days":0},"note":"x"}}'::jsonb, true) then
    raise exception 'BASE_VALIDATOR_ANSWERS';
  end if;
  -- checks (fixed word list, 0..8, distinct) and section (row-id rules), tasks only.
  if not flowme_private.tu_own_values_valid_v1('{"checks":[]}'::jsonb, true)
     or not flowme_private.tu_own_values_valid_v1('{"checks":["no-base","near-name","ampm"]}'::jsonb, true)
     or not flowme_private.tu_own_values_valid_v1('{"checks":["no-base","near-name","ampm","unreadable","multiple-dates","duplicate","checkmark","year-far"]}'::jsonb, true)
     or not flowme_private.tu_own_values_valid_v1('{"checks":["typo","weekday-mismatch"],"section":"sec-1","base":{"id":"task-m1","gap":{"months":0,"days":0}}}'::jsonb, true)
     or not flowme_private.tu_own_values_valid_v1('{"section":"준비"}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"checks":["no-base"]}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"section":"sec-1"}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"checks":["no-base","no-base"]}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"checks":["no-base","near-name","ampm","unreadable","multiple-dates","duplicate","checkmark","year-far","typo"]}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"checks":["later"]}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"checks":["NO-BASE"]}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"checks":[1]}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"checks":"no-base"}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"section":""}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"section":"   "}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"section":7}'::jsonb, true) then
    raise exception 'CHECKS_SECTION_VALIDATOR_ANSWERS';
  end if;
  -- Everything 20261202100000 accepted is still accepted.
  if not flowme_private.tu_own_values_valid_v1('{"links":[{"url":"https://a.kr","label":"x"}],"after":"task-1","place":"도서관","goal":{"target":8,"unit":"잔"}}'::jsonb, true)
     or not flowme_private.tu_own_values_valid_v1('{"item_memos":{"i1":"x"},"links":[]}'::jsonb, false) then
    raise exception 'OLD_OWN_VALUES_ANSWERS';
  end if;
end;
$answers$;
-- D1, D2, D6: the same answers as the planned app rule check (model/wire.ts rule).
do $repeat$
begin
  if not flowme_private.tu_repeat_valid_stage3('{"title":"분기 정산","rule":{"freq":"yearly","months":[3,6,9,12],"month_day":1},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or not flowme_private.tu_repeat_valid_stage3('{"title":"반기 점검","rule":{"freq":"yearly","months":[5,11],"month_day":31},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or not flowme_private.tu_repeat_valid_stage3('{"title":"물 갈기","rule":{"freq":"daily","interval":14,"from":"plan"},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or not flowme_private.tu_repeat_valid_stage3('{"title":"격주 화","rule":{"freq":"weekly","interval":2,"weekdays":[2],"from":"plan"},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or not flowme_private.tu_repeat_valid_stage3('{"title":"어머니 생신","rule":{"freq":"yearly","calendar":"lunar","month":3,"month_day":5},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or not flowme_private.tu_repeat_valid_stage3('{"title":"제사","rule":{"freq":"yearly","calendar":"lunar","month":6,"month_day":30,"leap":true},"ends":{"kind":"until","date":"2050-11-18"},"start_date":"2026-12-03"}'::jsonb)
     or not flowme_private.tu_repeat_valid_stage3('{"title":"생일","rule":{"freq":"yearly","month":5,"month_day":31},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or not flowme_private.tu_repeat_valid_stage3('{"title":"6개월마다","rule":{"freq":"monthly","interval":6,"month_day":3},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"x","rule":{"freq":"yearly","months":[3],"month_day":1},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"x","rule":{"freq":"yearly","months":[6,3],"month_day":1},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"x","rule":{"freq":"yearly","months":[3,3],"month_day":1},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"x","rule":{"freq":"yearly","months":[0,5],"month_day":1},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"x","rule":{"freq":"yearly","months":[3,13],"month_day":1},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"x","rule":{"freq":"yearly","months":[3,6],"month":3,"month_day":1},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"x","rule":{"freq":"monthly","months":[3,6],"month_day":1},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"x","rule":{"freq":"daily","interval":14,"from":"done"},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"x","rule":{"freq":"daily","from":"plan"},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"x","rule":{"freq":"yearly","calendar":"lunar","month":3,"month_day":31},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"x","rule":{"freq":"yearly","calendar":"lunar","month":3,"month_day":5,"leap":false},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"x","rule":{"freq":"yearly","calendar":"solar","month":3,"month_day":5},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"x","rule":{"freq":"yearly","calendar":"lunar","months":[3,6],"month_day":5},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"x","rule":{"freq":"monthly","calendar":"lunar","month_day":5},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"x","rule":{"freq":"yearly","interval":2,"month":3,"month_day":5},"ends":{"kind":"none"},"start_date":"2026-12-03"}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"x","rule":{"freq":"daily"},"ends":{"kind":"none"},"start_date":"2026-12-03","own_values":{"base":{"id":"task-m1","gap":{"months":0,"days":0}}}}'::jsonb) then
    raise exception 'REPEAT_V14_VALIDATOR_ANSWERS';
  end if;
end;
$repeat$;
-- tu_apply_v1 is checked by md5 and ACL only: it writes rows as auth.uid(). A behaviour check belongs in a throwaway
-- database: with task B holding base {id:A}, a command [task.move A, task.move B with a stale base] is rejected whole
-- ('exists' on both ops, A not moved); the same two moves on tasks without base/due_base/milestone apply A and keep B.
-- tu_folder_stage2 is checked by md5 and ACL only: it writes rows as auth.uid(). A behaviour check belongs in a throwaway
-- database: folder.set {closed_on:'2026-12-03'} applies, the column reads 2026-12-03 and ext.folderMarks.closed_on holds
-- the mark; {closed_on:null} opens it again; {closed_on:'2026-13-01'} and {closed_on:3} are refused 'shape'.
-- tu_morning_rows_internal_v1 is checked by md5 and ACL only: its answers need task rows. A behaviour check belongs in a
-- throwaway database (an open task due tomorrow with do_date last week: overdue 1 before apply, 0 after), not in prod.
-- tu_flow_project_v1 cannot be answered here without rows (it reads published versions). After apply, read one published
-- Flow from before (any id) through public.flowme_tu_flow_public_v1 and compare it to a copy taken before apply: it must be
-- byte-identical (no version has the new keys yet).
-- How many rows already hold the new keys (0 until FLOWME_TU_DATES_WRITE and an app switch are on):
-- base_rows|due_base_rows|milestone_rows|checks_rows|section_rows|repeat_rule_rows|version_rows.
-- (closed_on folders: compare 'closed_folders|N' with the precheck; it grows only once the app switch sends it.)
select (select count(*) from flowme_private.tu_tasks_v1 t where t.own_values ? 'base')
       || '|' || (select count(*) from flowme_private.tu_tasks_v1 t where t.own_values ? 'due_base')
       || '|' || (select count(*) from flowme_private.tu_tasks_v1 t where t.own_values ? 'milestone')
       || '|' || (select count(*) from flowme_private.tu_tasks_v1 t where t.own_values ? 'checks')
       || '|' || (select count(*) from flowme_private.tu_tasks_v1 t where t.own_values ? 'section')
       || '|' || (select count(*) from flowme_private.tu_repeats_v1 r where r.rule ?| array['months','from','calendar'])
       || '|' || (select count(*) from flowme_private.tu_flow_versions_v1 v where v.ext ?| array['anchors','sections']) as v14_rows;
select 'closed_folders|' || count(*) from flowme_private.tu_folders_v1 f where f.closed_on is not null;
rollback;
