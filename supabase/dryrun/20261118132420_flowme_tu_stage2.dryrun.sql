-- Synthetic rows exist only inside this transaction. Run this file as one unit after its stage migration.
-- Uses the deployed private operation/receipt schema. Public authentication and batch signing are separate checks.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

do $fixture$
declare fixture_owner uuid:=pg_catalog.gen_random_uuid();
begin
  insert into flowme_private.tu_accounts_v1(owner_id,state) values(fixture_owner,'moved');
  perform pg_catalog.set_config('request.jwt.claim.sub',fixture_owner::text,true);
  perform pg_catalog.set_config('request.jwt.claims',pg_catalog.jsonb_build_object('sub',fixture_owner)::text,true);
  if auth.uid() is distinct from fixture_owner then raise exception 'dry run fixture owner mismatch';end if;
end;
$fixture$;

-- Keep the real per-op result and effect so production undo functions can verify the operation, device and epoch.
create function pg_temp.tu_dry_op(body jsonb, fixture_device text default 'dry-device-a')
returns jsonb language plpgsql security invoker set search_path='' as $op$
declare fixture_owner uuid:=auth.uid(); fixture_seq bigint; tag text:=coalesce(body->>'opId','op-'||pg_catalog.gen_random_uuid()::text);
  at_ms bigint:=(extract(epoch from pg_catalog.clock_timestamp())*1000)::bigint;
  cmd jsonb:=body||pg_catalog.jsonb_build_object('opId',tag,'at',at_ms);
  answer jsonb;
begin
  select a.seq+1 into strict fixture_seq from flowme_private.tu_accounts_v1 a where a.owner_id=fixture_owner for update;
  answer:=flowme_private.tu_operation_internal_v1(cmd,pg_catalog.jsonb_build_object('s',fixture_seq,'t',at_ms,'d',fixture_device));
  fixture_seq:=greatest(fixture_seq,(answer->>'high')::bigint);
  insert into flowme_private.tu_ops_v1(owner_id,op_id,cmd_id,batch_id,epoch,seq,device_id,kind,entity_id,payload,result,effect)
    values(fixture_owner,tag,'cmd-'||tag,'batch-'||tag,1,fixture_seq,fixture_device,cmd->>'kind',cmd->>'id',cmd,answer->>'result',answer->'effect');
  update flowme_private.tu_accounts_v1 a set seq=fixture_seq where a.owner_id=fixture_owner;
  return answer||pg_catalog.jsonb_build_object('opId',tag,'seq',fixture_seq);
end;
$op$;

do $checks$
declare tid text:='task-'||pg_catalog.gen_random_uuid()::text; fid text:='folder-'||pg_catalog.gen_random_uuid()::text; actor uuid:=auth.uid(); saved jsonb; answer jsonb;
begin
  perform pg_temp.tu_dry_op(jsonb_build_object('kind','folder.put','id',fid,'row',jsonb_build_object('title','synthetic folder','sort_key','K')));
  perform pg_temp.tu_dry_op(jsonb_build_object('kind','task.put','id',tid,'row',jsonb_build_object('title','synthetic second','do_unit','none','folder_id',fid,'sort_key','K')));
  saved:=pg_temp.tu_dry_op(jsonb_build_object('kind','record.put','id',tid,'base',2,'day','2026-01-01','percent',65));
  answer:=pg_temp.tu_dry_op(jsonb_build_object('kind','record.put','id',tid,'base',3,'day','2026-01-01','percent',0,'undoOf',saved->>'opId'));
  if answer->>'result'<>'applied' or not exists(select 1 from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=tid and t.percent=0)
     then raise exception 'progress undo failed';end if;
  saved:=pg_temp.tu_dry_op(jsonb_build_object('kind','folder.delete','id',fid,'base',4,'withTasks',true,'deleteBatch','dry-delete'));
  if not exists(select 1 from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=tid and t.delete_batch='dry-delete') then raise exception 'folder family delete failed';end if;
  perform pg_temp.tu_dry_op(jsonb_build_object('kind','folder.restore','id',fid,'deleteBatch','dry-delete'));
  if not exists(select 1 from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=tid and t.folder_id=fid and t.deleted_at is null)
     then raise exception 'folder family restoration failed';end if;
end;
$checks$;
rollback;
