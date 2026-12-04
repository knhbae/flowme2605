-- Read-only check for 20261205120000_flowme_tu_flow_link_v1. Changes nothing (begin read only … rollback).
-- Run before apply (PASS_BASE) and after (PASS_APPLIED). BASE_CHANGED means prod drifted: stop.
--   base    7c5f1d804c4d57b9189932abbb946c4e  (20261126160000)
--   applied b822a4a8ecb0efac2f98649b5a0e68f6  (20261205120000)
begin read only;
set local search_path=pg_catalog;
select 'tu_flow_publish_v1(text,text)|' || case md5(replace(p.prosrc,E'\r',''))
         when '7c5f1d804c4d57b9189932abbb946c4e' then 'PASS_BASE|'
         when 'b822a4a8ecb0efac2f98649b5a0e68f6' then 'PASS_APPLIED|'
         else 'BASE_CHANGED|' end || md5(replace(p.prosrc,E'\r',''))
  from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_flow_publish_v1(text,text)');
-- Attributes as before: plpgsql, volatile, security definer, search_path '' and row_security off, returns jsonb.
select 'attributes|' || case when l.lanname = 'plpgsql' and p.provolatile = 'v' and p.prosecdef
         and p.proconfig = array['search_path=""','row_security=off'] and p.prorettype = 'jsonb'::regtype then 'PASS' else 'CHANGED' end
       || '|' || l.lanname || '|' || p.provolatile || '|' || p.prosecdef || '|' || coalesce(array_to_string(p.proconfig, ','), '')
       || '|' || p.prorettype::regtype || '|' || pg_get_userbyid(p.proowner)
  from pg_proc p join pg_language l on l.oid = p.prolang
 where p.oid=to_regprocedure('flowme_private.tu_flow_publish_v1(text,text)');
-- Writes stay signed-in only: authenticated may run the publish wrapper and its private body, anon neither.
select 'acl_publish|' || case when has_function_privilege('authenticated','public.flowme_tu_flow_publish_v1(text,text)','execute')
         and has_function_privilege('authenticated','flowme_private.tu_flow_publish_v1(text,text)','execute')
         and not has_function_privilege('anon','public.flowme_tu_flow_publish_v1(text,text)','execute')
         and not has_function_privilege('anon','flowme_private.tu_flow_publish_v1(text,text)','execute')
         and not has_function_privilege('anon','public.flowme_tu_flow_read_v1(text,text,text)','execute')
       then 'PASS' else 'CHANGED' end;
-- The login-free read the link needs (granted by 20261123190000, applied 11/23; no change here): anon runs the public
-- wrapper, a security definer that checks the id shape, and has no usage on flowme_private. CLOSED means
-- supabase/approval/step6-close-public-read.sql ran since: links would not open without signing in.
select 'public_read|' || case when has_function_privilege('anon','public.flowme_tu_flow_public_v1(text,text)','execute')
         and (select p.prosecdef from pg_proc p where p.oid=to_regprocedure('public.flowme_tu_flow_public_v1(text,text)'))
         and not has_schema_privilege('anon','flowme_private','usage')
       then 'PASS' else 'CLOSED' end;
-- The unlisted mark is the app's: the public projection never names it.
select 'projection|' || case when position('visibility' in p.prosrc) = 0 then 'PASS' else 'CHANGED' end
  from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_flow_project_v1(text,text)');
-- Links so far (counts only): live and turned off.
select 'links|live|' || count(*) filter (where not h.archived) || '|off|' || count(*) filter (where h.archived)
  from flowme_private.tu_flows_v1 h join flowme_private.tu_flow_versions_v1 v
    on v.owner_id = h.owner_id and v.flow_id = h.id and v.id = h.current_version_id
 where v.ext->>'visibility' = 'unlisted';
rollback;
