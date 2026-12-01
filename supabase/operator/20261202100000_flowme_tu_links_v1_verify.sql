-- Read-only post-apply verification of 20261202100000_flowme_tu_links_v1. Changes nothing.
begin read only;
set local search_path=pg_catalog;
do $guard$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p
    where p.oid=to_regprocedure('flowme_private.tu_own_values_valid_v1(jsonb,boolean)');
  if got is distinct from '25a0de5d0a3a8ade3ab9e47235e21e1a' then
    raise exception 'BASE_CHANGED tu_own_values_valid_v1(jsonb,boolean) expected 25a0de5d0a3a8ade3ab9e47235e21e1a got %',got;
  end if;
end;
$guard$;
do $acl$
begin
  if exists(select from (values ('anon'),('authenticated'),('service_role')) actor(role_name)
       where has_function_privilege(actor.role_name,'flowme_private.tu_own_values_valid_v1(jsonb,boolean)','execute')) then
    raise exception 'LINKS_ACL_CHANGED';
  end if;
end;
$acl$;
-- The same answers as isLinkList / isValidOwnValues (lib/flow/task-unit/model/task-links.test.ts checks the app side).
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
end;
$answers$;
-- How many rows already hold links (0 until the app's LINKS_WRITE is turned on).
select (select count(*) from flowme_private.tu_tasks_v1 t where t.own_values ? 'links')
     + (select count(*) from flowme_private.tu_repeats_v1 r where r.own_values ? 'links')
     + (select count(*) from flowme_private.tu_occurrences_v1 o where o.ext->'own_values' ? 'links') as link_rows;
rollback;
