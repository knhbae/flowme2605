-- Read-only post-apply verification of 20261202100000_flowme_tu_links_v1. Changes nothing.
begin read only;
set local search_path=pg_catalog;
do $guard$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_own_values_valid_v1(jsonb,boolean)');
  if got is distinct from '2848a3bc176d977453907088bfb01584' and got is distinct from '2848a3bc176d977453907088bfb01584' then
    raise exception 'BASE_CHANGED tu_own_values_valid_v1(jsonb,boolean) expected 2848a3bc176d977453907088bfb01584 or 2848a3bc176d977453907088bfb01584 got %',got;
  end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_repeat_valid_stage3(jsonb)');
  if got is distinct from '33a759672db97eeccfe93cbf3e0e1b02' and got is distinct from '33a759672db97eeccfe93cbf3e0e1b02' then
    raise exception 'BASE_CHANGED tu_repeat_valid_stage3(jsonb) expected 33a759672db97eeccfe93cbf3e0e1b02 or 33a759672db97eeccfe93cbf3e0e1b02 got %',got;
  end if;
end;
$guard$;
do $acl$
begin
  if exists(select from (values ('anon'),('authenticated'),('service_role')) actor(role_name)
       where has_function_privilege(actor.role_name,'flowme_private.tu_own_values_valid_v1(jsonb,boolean)','execute')
          or has_function_privilege(actor.role_name,'flowme_private.tu_repeat_valid_stage3(jsonb)','execute')) then
    raise exception 'NEW_FIELDS_ACL_CHANGED';
  end if;
end;
$acl$;
-- The same answers as the app validators (model/task-links.test.ts, model/new-fields.test.ts).
do $answers$
begin
  if not flowme_private.tu_own_values_valid_v1('{"links":[{"url":"https://eclass.school.ac.kr/assign/2931","label":"기말 과제 제출"}]}'::jsonb, false)
     or not flowme_private.tu_own_values_valid_v1('{"links":[{"url":"http://a.kr"},{"url":"https://b.kr/x?y=1#z"}],"place":"도서관"}'::jsonb, false)
     or not flowme_private.tu_own_values_valid_v1('{"links":[],"goal":{"target":8,"unit":"잔"}}'::jsonb, true)
     or not flowme_private.tu_own_values_valid_v1('{"place":"헬스장","cost":"1만원","supplies":"운동화","duration":"30분"}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"links":[{"url":"javascript:alert(1)"}]}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"links":[{"url":"HTTPS://a.kr"}]}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"links":[{"url":"https:///x"}]}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"links":[{"url":"https://a.kr/b c"}]}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"links":[{"url":"https://a.kr","label":""}]}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"links":[{"url":"https://a.kr","label":" 앞 공백"}]}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"links":[{"url":"https://a.kr","title":"x"}]}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"links":{"url":"https://a.kr"}}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"links":[{"url":"https://1.kr"},{"url":"https://2.kr"},{"url":"https://3.kr"},{"url":"https://4.kr"},{"url":"https://5.kr"},{"url":"https://6.kr"}]}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"goal":{"target":8,"unit":"잔"}}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"room":"x"}'::jsonb, false) then
    raise exception 'LINKS_VALIDATOR_ANSWERS';
  end if;
  if not flowme_private.tu_own_values_valid_v1('{"after":"task-0b7c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3","place":"도서관"}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"after":"task-1"}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"after":""}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"after":"   "}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"after":7}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1(jsonb_build_object('after', repeat('a', 161)), true) then
    raise exception 'AFTER_VALIDATOR_ANSWERS';
  end if;
  if not flowme_private.tu_own_values_valid_v1('{"item_memos":{"i1":"이번엔 3세트만","i2":"첫 줄\n둘째 줄"},"links":[]}'::jsonb, false)
     or not flowme_private.tu_own_values_valid_v1('{"item_memos":{}}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"item_memos":{"i1":"x"}}'::jsonb, true)
     or flowme_private.tu_own_values_valid_v1('{"item_memos":{"i1":""}}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"item_memos":{" ":"x"}}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"item_memos":{"i1":3}}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1('{"item_memos":["x"]}'::jsonb, false)
     or flowme_private.tu_own_values_valid_v1(jsonb_build_object('item_memos', jsonb_build_object('i1', repeat('a', 2001))), false) then
    raise exception 'ITEM_MEMO_VALIDATOR_ANSWERS';
  end if;
  if not flowme_private.tu_repeat_valid_stage3('{"title":"운동","rule":{"freq":"daily"},"ends":{"kind":"none"},"start_date":"2026-12-02","checklist":[{"id":"i1","title":"스쿼트","memo":"무릎 조심"},{"id":"i2","title":"런지"}]}'::jsonb)
     or not flowme_private.tu_repeat_valid_stage3('{"title":"운동","rule":{"freq":"daily"},"ends":{"kind":"none"},"start_date":"2026-12-02","own_values":{"links":[{"url":"https://a.kr"}],"place":"헬스장"}}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"운동","rule":{"freq":"daily"},"ends":{"kind":"none"},"start_date":"2026-12-02","checklist":[{"id":"i1","title":"스쿼트","memo":""}]}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"운동","rule":{"freq":"daily"},"ends":{"kind":"none"},"start_date":"2026-12-02","checklist":[{"id":"i1","title":"스쿼트","note":"x"}]}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"운동","rule":{"freq":"daily"},"ends":{"kind":"none"},"start_date":"2026-12-02","own_values":{"item_memos":{"i1":"x"}}}'::jsonb)
     or flowme_private.tu_repeat_valid_stage3('{"title":"운동","rule":{"freq":"daily"},"ends":{"kind":"none"},"start_date":"2026-12-02","own_values":{"after":"task-1"}}'::jsonb) then
    raise exception 'REPEAT_VALIDATOR_ANSWERS';
  end if;
end;
$answers$;
-- How many rows already hold the new keys (0 until FLOWME_TU_FIELDS_WRITE and an app switch are on).
select (select count(*) from flowme_private.tu_tasks_v1 t where t.own_values ? 'links')
     + (select count(*) from flowme_private.tu_repeats_v1 r where r.own_values ? 'links')
     + (select count(*) from flowme_private.tu_occurrences_v1 o where o.ext->'own_values' ? 'links') as link_rows,
       (select count(*) from flowme_private.tu_tasks_v1 t where t.own_values ? 'after') as after_rows,
       (select count(*) from flowme_private.tu_repeats_v1 r where exists(select from pg_catalog.jsonb_array_elements(r.checklist) c where c.value ? 'memo'))
     + (select count(*) from flowme_private.tu_occurrences_v1 o where o.ext->'own_values' ? 'item_memos') as item_memo_rows;
rollback;
