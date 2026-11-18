-- Only on an explicitly approved disposable verification database. Every write below is rolled back.
begin;
set local statement_timeout='45s';
set local lock_timeout='3s';
create function pg_temp.flow_test_call(input jsonb,ephemeral_key bytea) returns jsonb language plpgsql security invoker set search_path=''
as $rpc$ declare raw_text text:=input::text;reply jsonb;ticket text;
begin
 ticket:=encode(extensions.hmac(convert_to(auth.uid()::text||E'\nflowme-tu-flow/1\n'||raw_text,'UTF8'),ephemeral_key,'sha256'),'hex');
 set local role authenticated;
 reply:=public.flowme_tu_flow_publish_v1(raw_text,ticket);
 reset role;return reply;
exception when others then reset role;raise;
end;$rpc$;
do $fixture$
declare
 owner_a uuid:=gen_random_uuid();owner_b uuid:=gen_random_uuid();session_a uuid:=gen_random_uuid();
 ephemeral_key bytea:=extensions.gen_random_bytes(32);f text:='flow-'||gen_random_uuid();v text:='fver-'||gen_random_uuid();
 v2 text:='fver-'||gen_random_uuid();
 cmd jsonb;h jsonb;ver jsonb;data_rows jsonb;plan jsonb;read_result jsonb;stamp timestamptz:=now();blocked boolean:=false;
begin
 if exists(select 1 from flowme_private.alpha_command_signing_keys_v1) then raise exception 'disposable database with empty signing table required';end if;
 insert into flowme_private.alpha_command_signing_keys_v1(id,secret_key) values(true,ephemeral_key);
 insert into auth.users(id) values(owner_a),(owner_b);
 insert into auth.sessions(id,user_id) values(session_a,owner_a);
 perform set_config('request.jwt.claim.sub',owner_a::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_a,'role','authenticated','is_anonymous',false,'session_id',session_a,'exp',extract(epoch from now())::bigint+3600)::text,true);
 insert into flowme_private.tu_accounts_v1(owner_id,state,epoch,seq) values(owner_a,'moved',1,0),(owner_b,'moved',1,0);
 h:=jsonb_build_object('id',f,'source_folder_id','synthetic-folder','archived',false,'seq',2,'created_at',stamp,'updated_at',stamp);
 ver:=jsonb_build_object('id',v,'flow_id',f,'number',1,'status','draft','title','published fixture','summary','','anchor','last','steps','[]'::jsonb,
   'source','{"kind":"mine","label":"","url":""}'::jsonb,'author_label','synthetic','ext','{"hidden":"private-owner-note"}'::jsonb,'seq',1,'created_at',stamp);
 data_rows:=jsonb_build_object('heads',jsonb_build_array(h),'versions',jsonb_build_array(ver),'folders','[]'::jsonb,'tasks','[]'::jsonb,'occurrences','[]'::jsonb,
   'repeats','[]'::jsonb,'imports','[]'::jsonb);
 plan:=jsonb_build_object('epoch',1,'from',0,'to',2,'rows',data_rows,'removedDrafts','[]'::jsonb,'outcome',jsonb_build_object('flowId',f,'versionId',v));
 cmd:=jsonb_build_object('requestId','draft','hash',repeat('1',64),'kind','draft.create','plan',plan);
 if pg_temp.flow_test_call(cmd-'requestId',ephemeral_key)->>'reason' is distinct from 'invalid'
   or pg_temp.flow_test_call(cmd-'kind',ephemeral_key)->>'reason' is distinct from 'invalid'
   or pg_temp.flow_test_call(cmd-'hash',ephemeral_key)->>'reason' is distinct from 'invalid'
   or pg_temp.flow_test_call(cmd#-'{plan,to}',ephemeral_key)->>'reason' is distinct from 'invalid'
   then raise exception 'incomplete signed command accepted';end if;
 if pg_temp.flow_test_call(cmd,ephemeral_key)->>'ok' is distinct from 'true' then raise exception 'draft rejected';end if;
 if pg_temp.flow_test_call(cmd,ephemeral_key)->>'replay' is distinct from 'true' then raise exception 'receipt lost';end if;
 if flowme_private.tu_flow_project_v1(f,null) is not null then raise exception 'draft published';end if;
 h:=h||jsonb_build_object('seq',4,'current_version_id',v);
 ver:=ver||jsonb_build_object('status','published','seq',3,'published_at',stamp);
 plan:=plan||jsonb_build_object('from',2,'to',4,'rows',data_rows||jsonb_build_object('heads',jsonb_build_array(h),'versions',jsonb_build_array(ver)));
 cmd:=cmd||jsonb_build_object('requestId','publish','kind','flow.publish','hash',repeat('2',64),'plan',plan);
 if pg_temp.flow_test_call(cmd,ephemeral_key)->>'ok' is distinct from 'true' then raise exception 'publish rejected';end if;
 read_result:=flowme_private.tu_flow_project_v1(f,v);
 if read_result->>'flowId' is distinct from f or read_result::text like '%private-owner-note%' then raise exception 'wrong public projection';end if;
 begin update flowme_private.tu_flow_versions_v1 fv set title='changed fixture' where fv.owner_id=owner_a and fv.id=v;
 exception when check_violation then blocked:=true;end;
 if not blocked then raise exception 'published version changed';end if;
 read_result:=flowme_private.tu_backup_document_v1();
 if read_result->>'format' is distinct from 'flowme-tu-backup/2' or (select count(*) from jsonb_each(read_result->'tables'))<>15
  or read_result#>>'{counts,tu_flow_versions_v1}' is distinct from '1' then raise exception 'backup row set';end if;
 -- Current-edition check: publish a second draft through the signed RPC, then call the public reader as its owner.
 ver:=ver||jsonb_build_object('id',v2,'number',2,'status','draft','title','second fixture','published_at',null,'seq',5);
 h:=h||jsonb_build_object('seq',6);
 plan:=plan||jsonb_build_object('from',4,'to',6,'rows',data_rows||jsonb_build_object('heads',jsonb_build_array(h),'versions',jsonb_build_array(ver)),
   'outcome',jsonb_build_object('flowId',f,'versionId',v2));
 cmd:=cmd||jsonb_build_object('requestId','draft2','kind','draft.create','hash',repeat('3',64),'plan',plan);
 if pg_temp.flow_test_call(cmd,ephemeral_key)->>'ok' is distinct from 'true' then raise exception 'second draft rejected';end if;
 h:=h||jsonb_build_object('seq',8,'current_version_id',v2);
 ver:=ver||jsonb_build_object('status','published','seq',7,'published_at',stamp);
 plan:=plan||jsonb_build_object('from',6,'to',8,'rows',data_rows||jsonb_build_object('heads',jsonb_build_array(h),'versions',jsonb_build_array(ver)));
 cmd:=cmd||jsonb_build_object('requestId','publish2','kind','flow.publish','hash',repeat('4',64),'plan',plan);
 if pg_temp.flow_test_call(cmd,ephemeral_key)->>'ok' is distinct from 'true' then raise exception 'second publish rejected';end if;
 if public.flowme_tu_flow_public_v1(f,v) is not null
   or public.flowme_tu_flow_public_v1(f,null)->>'versionId' is distinct from v2
   or public.flowme_tu_flow_public_v1(f,v2)->>'versionId' is distinct from v2 then raise exception 'public read crossed edition boundary';end if;
 -- End current-edition check.
 if exists(select 1 from flowme_private.tu_flows_v1 h2 where h2.owner_id=owner_b) then raise exception 'other owner changed';end if;
 if has_function_privilege('anon','public.flowme_tu_flow_public_v1(text,text)','execute') then raise exception 'separate public approval must be closed';end if;
end;$fixture$;
rollback;
