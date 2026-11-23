-- Only for a disposable database, AFTER 20261123190000_flowme_tu_public_import_v1 is applied. Production had no readable Flow on 11/23, so the success
-- paths of the public read and the counter are checked here on synthetic rows (Codex security review P2-4):
-- current version, explicit current and previous version, unknown Flow, withdrawn and draft-only Flows, and a counter
-- that skips the author, counts an account once, skips an undone import and hides fewer than 3 from anon.
-- Expected end: ERROR:  FIXTURE_OK. Nothing is kept either way.
-- Refuses before any write unless the session says it is a disposable database (Codex r2): the local runner sets
-- flowme.fixture_db=yes for this one session (PGOPTIONS); nothing sets it on the real database.
begin;
set local lock_timeout='3s';
set local statement_timeout='60s';
do $fixture$
declare
 a uuid:=gen_random_uuid(); o1 uuid:=gen_random_uuid(); o2 uuid:=gen_random_uuid(); o3 uuid:=gen_random_uuid(); o4 uuid:=gen_random_uuid();
 f1 text:='flow-'||gen_random_uuid(); v1 text:='fver-'||gen_random_uuid(); v2 text:='fver-'||gen_random_uuid();
 f2 text:='flow-'||gen_random_uuid(); v3 text:='fver-'||gen_random_uuid();
 f3 text:='flow-'||gen_random_uuid(); v4 text:='fver-'||gen_random_uuid();
 f4 text:='flow-'||gen_random_uuid(); v5 text:='fver-'||gen_random_uuid();
 got jsonb; n integer;
begin
 if current_setting('flowme.fixture_db',true) is distinct from 'yes' then
  raise exception 'FIXTURE_REFUSED: not marked as a disposable database (flowme.fixture_db=yes); nothing was written';
 end if;
 insert into auth.users(id) values(a),(o1),(o2),(o3),(o4);
 insert into flowme_private.tu_accounts_v1(owner_id,state,epoch,seq) select x,'moved',1,1 from unnest(array[a,o1,o2,o3,o4]) x;
 insert into flowme_private.tu_flows_v1(owner_id,id,source_folder_id,current_version_id,archived,seq,created_at,updated_at) values
  (a,f1,'fo1',v2,false,1,now(),now()),(a,f2,'fo2',v3,true,2,now(),now()),(a,f3,'fo3',null,false,3,now(),now()),(a,f4,'fo4',v5,false,4,now(),now());
 insert into flowme_private.tu_flow_versions_v1(owner_id,flow_id,id,number,status,title,summary,anchor,steps,source,author_label,ext,seq,created_at,published_at)
  select a,x.flow,x.id,x.number,x.status,'이사 준비','요약','"last"','[{"id":"s1","title":"견적 받기","description":"","completion":"","sourceUrl":"","caution":"","when":{"unit":"day","offset":-14},"time":null,"dueOffset":null,"subchecks":[],"repeat":null}]'::jsonb,'{"kind":"official","label":"FlowMe","url":"https://example.org/a"}',
   'FlowMe 정리','{"private":"hidden-ext"}',x.number+10,now(),case when x.status='published' then now() end
  from (values(f1,v1,1,'published'),(f1,v2,2,'published'),(f2,v3,1,'published'),(f3,v4,1,'draft'),(f4,v5,1,'published')) x(flow,id,number,status);
 insert into flowme_private.tu_flow_imports_v1(owner_id,id,folder_id,flow_ref,anchor_date,items,seq)
  select x.owner,x.id,'fi-'||x.id,jsonb_build_object('flow',jsonb_build_object('flowId',x.flow,'anchor','last'),'undone',x.undone),'2026-12-20','[]',1
  from (values(a,'i-a',f1,false),(o1,'i-o1a',f1,false),(o1,'i-o1b',f1,false),(o2,'i-o2',f1,false),(o3,'i-o3',f1,false),(o4,'i-o4',f1,true),
    (o1,'i-o1c',f4,false),(o2,'i-o2c',f4,false)) x(owner,id,flow,undone);

 set local role anon;
 got:=public.flowme_tu_flow_public_v1(f1,null);
 if got is null or got->>'versionId' is distinct from v2 or (got->>'number')::int is distinct from 2 then raise exception 'current version not served';end if;
 if (select array_agg(k order by k collate "C") from jsonb_object_keys(got) k) is distinct from array['anchor','authorLabel','flowId','number','publishedAt','source','steps','summary','title','versionId']::text[] then raise exception 'unexpected keys';end if;
 if position('hidden-ext' in got::text)>0 or position(a::text in got::text)>0 then raise exception 'ext or owner id in the public answer';end if;
 if public.flowme_tu_flow_public_v1(f1,v2) is null then raise exception 'explicit current version not served';end if;
 if public.flowme_tu_flow_public_v1(f1,v1) is not null then raise exception 'previous version served';end if;
 if public.flowme_tu_flow_public_v1('flow-'||gen_random_uuid(),null) is not null then raise exception 'unknown Flow answered';end if;
 if public.flowme_tu_flow_public_v1(f2,null) is not null or public.flowme_tu_flow_importers_v1(f2) is not null then raise exception 'withdrawn Flow answered';end if;
 if public.flowme_tu_flow_public_v1(f3,null) is not null or public.flowme_tu_flow_importers_v1(f3) is not null then raise exception 'draft-only Flow answered';end if;
 n:=public.flowme_tu_flow_importers_v1(f1);
 if n is distinct from 3 then raise exception 'importers %: expected 3 (author skipped, one account once, undone skipped)',n;end if;
 if public.flowme_tu_flow_importers_v1(f4) is not null then raise exception 'fewer than 3 importers reached anon';end if;
 reset role;
 if flowme_private.tu_flow_importers_v1(f4) is distinct from 2 then raise exception 'private exact count lost';end if;
 update flowme_private.tu_flows_v1 set archived=true where id=f1;
 set local role anon;
 if public.flowme_tu_flow_public_v1(f1,null) is not null or public.flowme_tu_flow_importers_v1(f1) is not null then raise exception 'withdrawing did not close the Flow';end if;
 reset role;
 raise exception 'FIXTURE_OK';
end;$fixture$;
rollback;
