-- Only for a separately approved disposable database. Requires the permission script, reviewed prerequisites and an empty signing table.
begin;
set local lock_timeout='3s';
set local statement_timeout='45s';
do $fixture$
declare a uuid:=gen_random_uuid();b uuid:=gen_random_uuid();sid uuid:=gen_random_uuid();secret bytea:=extensions.gen_random_bytes(32);
 f text:='flow-'||gen_random_uuid();v text:='fver-'||gen_random_uuid();rid text:=encode(extensions.gen_random_bytes(32),'hex');
 input jsonb;raw_text text;ticket text;reply jsonb;scope jsonb;at_ms bigint;
begin
 if exists(select 1 from flowme_private.alpha_command_signing_keys_v1) or not flowme_private.tu_account_erasure_approved_v1() then raise exception 'approved disposable fixture only';end if;
 insert into flowme_private.alpha_command_signing_keys_v1(id,secret_key) values(true,secret);
 insert into auth.users(id) values(a),(b);insert into auth.sessions(id,user_id,created_at) values(sid,a,now());
 perform set_config('request.jwt.claim.sub',a::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'session_id',sid,'role','authenticated','is_anonymous',false,'exp',extract(epoch from now())::bigint+3600)::text,true);
 insert into flowme_private.tu_accounts_v1(owner_id,state,epoch,seq) values(a,'moved',1,2),(b,'moved',1,3);
 insert into flowme_private.tu_flows_v1(owner_id,id,source_folder_id,current_version_id,archived,seq,created_at,updated_at) values(a,f,'folder-a',v,false,2,now(),now());
 insert into flowme_private.tu_flow_versions_v1(owner_id,flow_id,id,number,status,title,summary,anchor,steps,source,author_label,ext,seq,created_at,published_at)
 values(a,f,v,1,'published','fixture edition','',to_jsonb('last'::text),'[]','{"kind":"mine","label":"","url":""}','fixture author','{}',1,now(),now());
 insert into flowme_private.tu_folders_v1(owner_id,id,title,sort_key,seq,source) values(b,'folder-b','my copy','A',1,jsonb_build_object('flow_id',f,'import_id','i'));
 insert into flowme_private.tu_tasks_v1(owner_id,id,folder_id,title,status,percent,sort_key,seq) values(b,'task-b','folder-b','my progress','open',65,'A',2);
 insert into flowme_private.tu_flow_imports_v1(owner_id,id,folder_id,flow_ref,seq) values(b,'i','folder-b',jsonb_build_object('flow',flowme_private.tu_flow_project_v1(f,v)),3);
 scope:=public.flowme_tu_account_prepare_v1();
 if scope#>>'{value,owner}' is distinct from a::text then raise exception 'scope or environment requires review';end if;
 at_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 input:=jsonb_build_object('receipt',rid,'session',sid,'epoch',1,'cursor',1,'legacyRevision',-1,'sourceFence',scope#>>'{value,sourceFence}','issued',at_ms,'confirmation','지우기','exportChoice','skip');
 raw_text:=(input||'{"issued":null,"cursor":2}'::jsonb)::text;ticket:=encode(extensions.hmac(convert_to(a::text||E'\nflowme-tu-account-delete/1\n'||raw_text,'UTF8'),secret,'sha256'),'hex');
 set local role authenticated;reply:=public.flowme_tu_account_delete_v1(raw_text,ticket);reset role;
 if reply->>'reason' is distinct from 'expired' or not exists(select 1 from auth.users u where u.id=a) then raise exception 'missing issue time accepted';end if;
 raw_text:=input::text;ticket:=encode(extensions.hmac(convert_to(a::text||E'\nflowme-tu-account-delete/1\n'||raw_text,'UTF8'),secret,'sha256'),'hex');
 set local role authenticated;reply:=public.flowme_tu_account_delete_v1(raw_text,ticket);reset role;
 if reply->>'reason' is distinct from 'changed' or not exists(select 1 from auth.users u where u.id=a) then raise exception 'stale fence lost data';end if;
 raw_text:=jsonb_set(input,'{cursor}','2')::text;ticket:=encode(extensions.hmac(convert_to(a::text||E'\nflowme-tu-account-delete/1\n'||raw_text,'UTF8'),secret,'sha256'),'hex');
 set local role authenticated;reply:=public.flowme_tu_account_delete_v1(raw_text,ticket);reset role;
 if reply#>>'{value,state}' is distinct from 'deleted' or exists(select 1 from auth.users u where u.id=a) or exists(select 1 from auth.sessions u where u.user_id=a)
   or exists(select 1 from flowme_private.tu_flow_versions_v1 fv where fv.owner_id=a) or flowme_private.tu_flow_project_v1(f,v) is not null then raise exception 'deletion incomplete';end if;
 if not exists(select 1 from flowme_private.tu_tasks_v1 t where t.owner_id=b and t.percent=65 and t.title='my progress')
  or not exists(select 1 from flowme_private.tu_flow_imports_v1 i where i.owner_id=b and i.flow_ref='{"kind":"author-deleted","label":"작성자가 지운 Flow"}'::jsonb) then raise exception 'recipient copy or source mismatch';end if;
 raw_text:=jsonb_build_object('receipt',rid,'at',floor(extract(epoch from statement_timestamp())*1000)::bigint)::text;
 ticket:=encode(extensions.hmac(convert_to(E'-\nflowme-tu-account-status/1\n'||raw_text,'UTF8'),secret,'sha256'),'hex');
 set local role anon;reply:=public.flowme_tu_account_status_v1(raw_text,ticket);reset role;
 if reply->'value' is distinct from 'true'::jsonb then raise exception 'lost reply cannot be confirmed';end if;
end;$fixture$;
rollback;
