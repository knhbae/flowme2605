-- Run as a single rollback-only transaction on an explicitly approved verification database.
-- The materializer is exercised with ephemeral owners. No live session is created and no authentication store is touched.
begin;
set local statement_timeout='30s';
set local lock_timeout='3s';

do $fixture$
declare owner_a uuid:=gen_random_uuid();owner_b uuid:=gen_random_uuid();bundle jsonb;second_bundle jsonb;owner_ref text;before_cursor bigint;
begin
  perform set_config('request.jwt.claim.sub',owner_a::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_a)::text,true);
  if auth.uid() is distinct from owner_a then raise exception 'fixture identity missing';end if;
  bundle:=flowme_private.tu_backup_document_v1();
  if bundle->>'state'<>'legacy' or bundle->>'epoch'<>'0' or bundle->>'cursor'<>'0' then raise exception 'empty backup head changed';end if;
  if flowme_private.tu_backup_v1()->>'reason' is distinct from 'unauthenticated' then raise exception 'public read boundary failed';end if;
  insert into flowme_private.tu_accounts_v1(owner_id,state,seq,epoch,settings) values(owner_a,'moved',12,2,'{"displayName":"fixture"}'),(owner_b,'returned',1,1,'{}');
  insert into flowme_private.tu_folders_v1(owner_id,id,title,sort_key,seq) values(owner_a,'f','folder','A',1);
  insert into flowme_private.tu_tasks_v1(owner_id,id,folder_id,title,memo,sort_key,seq,deleted_at)
    values(owner_a,'t','f','deleted fixture','keep ~flowme-tu-owner~ and '||owner_a::text,'A',2,now()),(owner_b,'t',null,'other owner fixture',null,'A',1,null);
  insert into flowme_private.tu_day_records_v1(owner_id,task_id,day,memo,seq) values(owner_a,'t','2026-11-18','dated memo',3);
  insert into flowme_private.tu_conflicts_v1(owner_id,id,entity,entity_id,grp,kept,other,seq,resolved_at,resolution)
    values(owner_a,'c','task','t','title','{"title":"kept"}','[{"v":{"title":"other"}}]',4,now(),'both');
  insert into flowme_private.tu_ops_v1(owner_id,op_id,cmd_id,batch_id,epoch,seq,device_id,kind,entity_id,payload,result,effect)
    values(owner_a,'o','c','b',2,5,'fixture','task.set','t','{"kind":"task.set"}','applied','{"fixtureEffect":true}');
  insert into flowme_private.tu_repeats_v1(owner_id,id,title,checklist,rule,start_date,ends,notify_off,seq)
    values(owner_a,'r','repeat','[]','{"freq":"daily"}','2026-11-18','{"kind":"none"}',false,6);
  insert into flowme_private.tu_occurrences_v1(owner_id,repeat_id,day,status,percent,title_snapshot,done_item_ids,at_ms,device_id,seq)
    values(owner_a,'r','2026-11-18','done',100,'old title','[]',1,'fixture',7);
  insert into flowme_private.tu_day_memos_v1(owner_id,id,body,sort_key,seq) values(owner_a,'m','undated memo','A',8);
  insert into flowme_private.tu_migrations_v1(owner_id,id,status,rules_version,source_revision,source_token,request_hash,preview_digest,snapshot,answers,counts,checks,retained_repeat_days,seq_at_commit,discarded)
    values(owner_a,'frame','committed',1,7,'source-digest','request-digest','preview-digest',jsonb_build_object('account',jsonb_build_object('ownerId',owner_a)),
      '{}','{}','{}','[]',9,'{"rows":{"old":"kept"}}');
  insert into flowme_private.tu_migration_ledger_v1(owner_id,migration_id,doc_id,line_index,line_id,raw,kind,dest)
    values(owner_a,'frame','doc',0,'l','frozen original','legacy-only','none');
  insert into flowme_private.tu_review_items_v1(owner_id,migration_id,id,source,doc_id,line_id,line_index,raw,reason,seq)
    values(owner_a,'frame','rv','device','doc','l',0,'received device copy','device-leftover',10);
  insert into flowme_private.tu_flow_imports_v1(owner_id,id,folder_id,flow_ref,items,seq)
    values(owner_a,'i','f','{"legacy":{"flowId":"example"}}','[{"task_id":"t"}]',11);
  select a.seq into before_cursor from flowme_private.tu_accounts_v1 a where a.owner_id=owner_a;
  bundle:=flowme_private.tu_backup_document_v1();
  owner_ref:=bundle->>'ownerRef';
  if bundle->>'format'<>'flowme-tu-backup/1' or bundle->>'scope'<>'server-snapshot' or bundle->>'epoch'<>'2' or bundle->>'cursor'<>'12'
    or (select count(*) from jsonb_each(bundle->'counts'))<>13 or exists(select 1 from jsonb_each(bundle->'counts') e(k,n) where e.n<>'1'::jsonb
      or jsonb_array_length(bundle->'tables'->e.k)<>1) then raise exception 'missing table or wrong snapshot head';end if;
  if strpos(bundle::text,owner_a::text)>0 or strpos(bundle::text,owner_b::text)>0 or strpos(bundle::text,'other owner fixture')>0
    or bundle#>>'{tables,tu_migrations_v1,0,snapshot,account,ownerId}'<>owner_ref
    or replace(bundle#>>'{tables,tu_tasks_v1,0,memo}',owner_ref,owner_a::text)<>'keep ~flowme-tu-owner~ and '||owner_a::text
    or bundle#>>'{tables,tu_conflicts_v1,0,resolution}'<>'both' or bundle#>>'{tables,tu_tasks_v1,0,deleted_at}' is null then raise exception 'source, ownership or tombstone mismatch';end if;
  second_bundle:=flowme_private.tu_backup_document_v1();
  if (second_bundle-'exportedAt') is distinct from (bundle-'exportedAt') or before_cursor<>(select a.seq from flowme_private.tu_accounts_v1 a where a.owner_id=owner_a)
    then raise exception 'read changed stored state';end if;
  perform set_config('request.jwt.claim.sub',owner_b::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_b)::text,true);
  bundle:=flowme_private.tu_backup_document_v1();
  if bundle->>'state'<>'returned' or bundle#>>'{tables,tu_tasks_v1,0,title}'<>'other owner fixture'
    or bundle#>>'{counts,tu_review_items_v1}'<>'0' then raise exception 'other owner isolation failed';end if;
end;
$fixture$;
rollback;
