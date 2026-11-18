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
declare actor uuid:=auth.uid(); rid text:='repeat-'||pg_catalog.gen_random_uuid()::text; next_id text:='repeat-'||pg_catalog.gen_random_uuid()::text;
  tid text:='task-'||pg_catalog.gen_random_uuid()::text; mid text:='memo-'||pg_catalog.gen_random_uuid()::text;
  saved jsonb; answer jsonb; draft jsonb; page jsonb; old_seq bigint;
begin
  -- The empty generation still has the exact three collection names understood by the first two clients.
  page:=flowme_private.tu_page_internal_v1(0,0,500,false);
  if page->'rows' is distinct from '{"tasks":[],"folders":[],"dayRecords":[]}'::jsonb then raise exception 'old page contract changed';end if;
  saved:=pg_temp.tu_dry_op('{"kind":"settings.set","id":"account","base":0,"value":{"displayName":"dry name","notifications":{"morningTime":"08:38"}}}');
  perform pg_temp.tu_dry_op('{"kind":"settings.set","id":"account","base":0,"value":{"notifications":{"quiet":false}}}','dry-device-b');
  answer:=pg_temp.tu_dry_op(jsonb_build_object('kind','stage3.undo','id','account','undoOf',saved->>'opId'));
  if answer->>'result'<>'applied' or not exists(select 1 from flowme_private.tu_accounts_v1 a where a.owner_id=actor and a.settings='{"notifications":{"quiet":false}}'::jsonb)
     then raise exception 'settings undo or independent choice failed';end if;
  draft:='{"title":"before","rule":{"freq":"daily"},"start_date":"2026-01-01","ends":{"kind":"none"}}';
  perform pg_temp.tu_dry_op(jsonb_build_object('kind','repeat.put','id',rid,'row',draft));
  saved:=pg_temp.tu_dry_op(jsonb_build_object('kind','occ.put','id',rid,'day','2026-01-01','base',0,'value',jsonb_build_object('status','done','done_on','2026-01-01','title_snapshot','first version')));
  old_seq:=(saved->>'seq')::bigint;
  begin
    perform pg_temp.tu_dry_op(jsonb_build_object('kind','occ.put','id',rid,'day','2026-01-01','base',0,'value',jsonb_build_object('title_snapshot','stale version')),'dry-device-b');
    raise exception 'same occurrence text was overwritten';
  exception when sqlstate 'TU001' then if sqlerrm<>'exists' then raise;end if;end;
  saved:=pg_temp.tu_dry_op(jsonb_build_object('kind','repeat.split','id',rid,'newId',next_id,'base',old_seq,'day','2026-01-02',
    'row',draft||'{"title":"after","start_date":"2026-01-02"}'::jsonb));
  answer:=pg_temp.tu_dry_op(jsonb_build_object('kind','stage3.undo','id',rid,'undoOf',saved->>'opId'));
  if answer->>'result'<>'applied' or not exists(select 1 from flowme_private.tu_repeats_v1 r where r.owner_id=actor and r.id=next_id and r.deleted_at is not null)
     then raise exception 'repeat split undo failed';end if;
  perform pg_temp.tu_dry_op(jsonb_build_object('kind','task.put','id',tid,'row',jsonb_build_object('title','detached','do_unit','none','sort_key','K')));
  answer:=pg_temp.tu_dry_op(jsonb_build_object('kind','occ.put','id',rid,'day','2026-01-02','base',old_seq,
    'value',jsonb_build_object('status','detached','detached_task_id',tid)));
  if answer->>'result'<>'applied' or not exists(select 1 from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=tid and t.repeat_from->>'repeat_id'=rid)
     then raise exception 'detach failed';end if;
  perform pg_temp.tu_dry_op(jsonb_build_object('kind','memo.put','id',mid,'row',jsonb_build_object('day',null,'body','expire this fixture')));
  perform pg_temp.tu_dry_op(jsonb_build_object('kind','memo.delete','id',mid,'base',(answer->>'seq')::bigint,'deleteBatch','dry-trash'));
  update flowme_private.tu_day_memos_v1 m set deleted_at=now()-interval '31 days' where m.owner_id=actor and m.id=mid;
  answer:=pg_temp.tu_dry_op('{"kind":"trash.purge","id":"account"}');
  if answer->>'result'<>'applied' or exists(select 1 from flowme_private.tu_day_memos_v1 m where m.owner_id=actor and m.id=mid)
    or not exists(select 1 from flowme_private.tu_accounts_v1 a where a.owner_id=actor and a.purge_floor>0)
    or not exists(select 1 from flowme_private.tu_occurrences_v1 o where o.owner_id=actor and o.repeat_id=rid and o.day='2026-01-01' and o.title_snapshot='first version' and o.status='done')
     then raise exception 'purge or historical occurrence failed';end if;
end;
$checks$;
rollback;
