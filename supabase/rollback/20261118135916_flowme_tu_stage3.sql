-- Roll back only after preserving materialized stage 3 rows.
begin;
do $guard$ begin
  if exists(select 1 from flowme_private.tu_repeats_v1) or exists(select 1 from flowme_private.tu_occurrences_v1)
     or exists(select 1 from flowme_private.tu_day_memos_v1) then raise exception 'stage3 rows require preservation before rollback'; end if;
end; $guard$;
create or replace function flowme_private.tu_operation_internal_v1(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $operation$
declare
  actor uuid := auth.uid();
  kind_name text := op->>'kind';
  required text[] := array['opId','kind','id','at'];
  optional text[] := '{}';
  before_conflict jsonb; answer jsonb;
  task flowme_private.tu_tasks_v1%rowtype;
  new_seq bigint := (mark->>'s')::bigint;
begin
  case kind_name
    when 'task.put','folder.put' then required := required || array['row'];
    when 'folder.set' then required:=required||array['base','value'];
    when 'folder.delete' then required:=required||array['base','withTasks','deleteBatch'];
    when 'folder.restore' then optional:=array['deleteBatch'];
    when 'record.put' then required:=required||array['base','day','percent']; optional:=array['undoOf'];
    when 'conflict.reopen' then required:=required||array['undoOf'];
    when 'task.set' then required := required || array['base','group','value'];
    when 'task.move' then required := required || array['base','today','to','sort_key']; optional := array['undoOf'];
    when 'task.delete' then required := required || array['base','deleteBatch'];
    when 'task.restore' then null;
    when 'conflict.resolve' then required := required || array['choose']; optional := array['otherDevice','copyId'];
    else raise exception using errcode = 'TU001', message = 'shape';
  end case;
  if not flowme_private.tu_keys_internal_v1(op, required, optional)
     or not flowme_private.tu_millis_internal_v1(op->'at')
     or (op ? 'base' and not flowme_private.tu_uint_internal_v1(op->'base'))
     or (op ? 'otherDevice' and not flowme_private.tu_text_internal_v1(op->'otherDevice',1,64))
     or (op ? 'undoOf' and not flowme_private.tu_text_internal_v1(op->'undoOf',1,160))
     or (op ? 'deleteBatch' and not flowme_private.tu_text_internal_v1(op->'deleteBatch',1,160)) then
    raise exception using errcode = 'TU001', message = 'shape';
  end if;
  if not flowme_private.tu_text_internal_v1(op->'id',1,160) then raise exception using errcode = 'TU001', message = 'id'; end if;
  if kind_name='folder.delete' and pg_catalog.jsonb_typeof(op->'withTasks') is distinct from 'boolean' then raise exception using errcode='TU001',message='shape'; end if;
  if op ? 'copyId' and (not flowme_private.tu_text_internal_v1(op->'copyId',1,160) or op->>'choose'<>'both') then raise exception using errcode='TU001',message='shape'; end if;
  if kind_name in ('folder.put','folder.set','folder.delete','folder.restore') then return flowme_private.tu_folder_stage2(op,mark); end if;
  if kind_name='record.put' then return flowme_private.tu_progress_stage2(op,mark); end if;
  if kind_name='conflict.reopen' then return flowme_private.tu_reopen_stage2(op,mark); end if;
  if kind_name='conflict.resolve' then
    select pg_catalog.to_jsonb(c)-'owner_id' into before_conflict from flowme_private.tu_conflicts_v1 c where c.owner_id=actor and c.id=op->>'id';
    answer:=case when op->>'choose'='both' then flowme_private.tu_both_stage2(op,mark) else flowme_private.tu_resolve_internal_v1(op,mark) end;
    if answer->>'result'='applied' then
      answer:=answer||pg_catalog.jsonb_build_object('effect',pg_catalog.jsonb_build_object('before',before_conflict,'s',new_seq,
        'copyId',case when answer->'createdTask'='true'::jsonb then op->>'copyId' end));
    end if;
    return answer;
  end if;
  if kind_name='task.put' then return flowme_private.tu_put_internal_v1(op,mark); end if;
  select t.* into task from flowme_private.tu_tasks_v1 t where t.owner_id = actor and t.id = op->>'id';
  if not found then raise exception using errcode = 'TU001', message = 'missing'; end if;
  if kind_name in ('task.set','task.move') then return flowme_private.tu_edit_internal_v1(op,mark,task); end if;
  if kind_name = 'task.restore' then
    if task.deleted_at is null then return '{"result":"noop"}'::jsonb; end if;
    perform flowme_private.tu_revive_internal_v1(task.id, new_seq);
  else
    if task.deleted_at is not null then return '{"result":"noop"}'::jsonb; end if;
    if exists (select 1 from pg_catalog.jsonb_each(task.groups) g
      where (g.value->>'s')::bigint > (op->'base')::bigint and g.value->>'d' <> mark->>'d') then
      return '{"result":"kept-other"}'::jsonb;
    end if;
    update flowme_private.tu_tasks_v1 t set deleted_at = pg_catalog.now(), delete_batch = op->>'deleteBatch',
      updated_at = pg_catalog.now(), seq = new_seq where t.owner_id = actor and t.id = task.id;
  end if;
  return '{"result":"applied"}'::jsonb;
end;
$operation$;
create or replace function flowme_private.tu_page_internal_v1(cursor_seq bigint, hi bigint, max_rows int, for_apply boolean)
returns jsonb language plpgsql stable security invoker set search_path = ''
as $page$
declare
  actor uuid := auth.uid();
  cutoff bigint;
  next_seq bigint;
  rows_value jsonb;
  conflicts_value jsonb;
begin
  -- STABLE gives all of these reads the caller's one statement snapshot.
  select s.seq into cutoff from (
    select t.seq from flowme_private.tu_tasks_v1 t where t.owner_id = actor and t.seq > cursor_seq and t.seq <= hi
    union all
    select f.seq from flowme_private.tu_folders_v1 f where f.owner_id = actor and f.seq > cursor_seq and f.seq <= hi
    union all
    select r.seq from flowme_private.tu_day_records_v1 r where r.owner_id = actor and r.seq > cursor_seq and r.seq <= hi
  ) s order by s.seq offset (case when for_apply then max_rows else max_rows - 1 end) limit 1;
  next_seq := coalesce(cutoff, hi);
  if not for_apply or cutoff is null then
    select pg_catalog.jsonb_build_object(
      'tasks', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) - 'owner_id' order by t.seq, t.id collate pg_catalog."C")
        from flowme_private.tu_tasks_v1 t where t.owner_id = actor and t.seq > cursor_seq and t.seq <= next_seq), '[]'::jsonb),
      'folders', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(f) - 'owner_id' order by f.seq, f.id collate pg_catalog."C")
        from flowme_private.tu_folders_v1 f where f.owner_id = actor and f.seq > cursor_seq and f.seq <= next_seq), '[]'::jsonb),
      'dayRecords', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) - 'owner_id' order by r.seq, r.task_id collate pg_catalog."C", r.day)
        from flowme_private.tu_day_records_v1 r where r.owner_id = actor and r.seq > cursor_seq and r.seq <= next_seq), '[]'::jsonb)
    ) into rows_value;
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) - 'owner_id' order by c.seq, c.id collate pg_catalog."C"), '[]'::jsonb)
    into conflicts_value from flowme_private.tu_conflicts_v1 c where c.owner_id = actor and c.resolved_at is null;
  return pg_catalog.jsonb_build_object('rows', rows_value, 'next', next_seq, 'conflicts', conflicts_value);
end;
$page$;
create or replace function flowme_private.tu_apply_v1(batch_text text, proof text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $tu_apply$
declare
  actor uuid := auth.uid();
  batch jsonb;
  command jsonb;
  op jsonb;
  op_count int := 0;
  op_ids text[] := '{}';
  logged_rejection boolean := false;
  signing_key bytea;
  account flowme_private.tu_accounts_v1%rowtype;
  stored flowme_private.tu_ops_v1%rowtype;
  current_seq bigint;
  seq_at_start bigint;
  now_ms bigint;
  task_count bigint;
  folder_count bigint;
  tasks_at_start bigint;
  folders_at_start bigint;
  result_name text;
  reason_name text;
  effect_value jsonb;
  outcome jsonb;
  command_results jsonb;
  all_results jsonb := '[]'::jsonb;
  page jsonb;
begin
  if actor is null or flowme_private.live_session_v1() is not true then
    return '{"ok":false,"reason":"unauthenticated"}'::jsonb;
  end if;
  if batch_text is null or pg_catalog.octet_length(batch_text) > 1000000 or proof is null or proof !~ '^[0-9a-f]{64}$' then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  begin
    batch := batch_text::jsonb;
  exception when data_exception then return '{"ok":false,"reason":"invalid"}'::jsonb;
  end;
  if not flowme_private.tu_keys_internal_v1(batch, array['schema','epoch','deviceId','batchId','cursor','commands'])
     or batch->>'schema' is distinct from 'flowme-tu-batch/1'
     or not flowme_private.tu_uint_internal_v1(batch->'epoch')
     or not flowme_private.tu_uint_internal_v1(batch->'cursor')
     or not flowme_private.tu_text_internal_v1(batch->'deviceId',1,64)
     or not flowme_private.tu_text_internal_v1(batch->'batchId',1,160)
     or pg_catalog.jsonb_typeof(batch->'commands') is distinct from 'array' then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  if pg_catalog.jsonb_array_length(batch->'commands') not between 1 and 200 then return '{"ok":false,"reason":"invalid"}'::jsonb; end if;
  for command in select item from pg_catalog.jsonb_array_elements(batch->'commands') as entries(item) loop
    if not flowme_private.tu_keys_internal_v1(command, array['cmdId','ops'])
       or not flowme_private.tu_text_internal_v1(command->'cmdId',1,160)
       or pg_catalog.jsonb_typeof(command->'ops') is distinct from 'array' then
      return '{"ok":false,"reason":"invalid"}'::jsonb;
    end if;
    if pg_catalog.jsonb_array_length(command->'ops') = 0 then return '{"ok":false,"reason":"invalid"}'::jsonb; end if;
    op_count := op_count + pg_catalog.jsonb_array_length(command->'ops');
    if op_count > 500 then return '{"ok":false,"reason":"invalid"}'::jsonb; end if;
    for op in select item from pg_catalog.jsonb_array_elements(command->'ops') as entries(item) loop
      -- A command rejection must itself be recordable and identifiable on replay.
      if not flowme_private.tu_text_internal_v1(op->'opId',1,160) or pg_catalog.jsonb_typeof(op->'kind') is distinct from 'string' then
        return '{"ok":false,"reason":"invalid"}'::jsonb;
      end if;
      op_ids := pg_catalog.array_append(op_ids, op->>'opId');
    end loop;
  end loop;
  if op_count <> (select pg_catalog.count(distinct id collate pg_catalog."C") from pg_catalog.unnest(op_ids) id) then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  select secret_key into signing_key from flowme_private.alpha_command_signing_keys_v1 where id;
  if signing_key is null then return '{"ok":false,"reason":"unavailable"}'::jsonb; end if;
  if proof <> pg_catalog.encode(extensions.hmac(pg_catalog.convert_to(
      actor::text || E'\n' || 'flowme-tu-batch/1' || E'\n' || batch_text,'UTF8'), signing_key, 'sha256'),'hex') then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  select a.* into account from flowme_private.tu_accounts_v1 a where a.owner_id = actor for update;
  if not found or account.state <> 'moved' then return '{"ok":false,"reason":"not-enabled"}'::jsonb; end if;
  if flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}'::jsonb; end if;
  if (batch->'epoch')::numeric <> account.epoch then return '{"ok":false,"reason":"epoch-mismatch"}'::jsonb; end if;
  current_seq := account.seq;
  now_ms := pg_catalog.floor(extract(epoch from pg_catalog.clock_timestamp()) * 1000)::bigint;
  for command in select item from pg_catalog.jsonb_array_elements(batch->'commands') as entries(item) loop
    seq_at_start := current_seq;
    tasks_at_start := task_count;
    folders_at_start := folder_count;
    command_results := '[]'::jsonb;
    begin
      for op in select item from pg_catalog.jsonb_array_elements(command->'ops') as entries(item) loop
        select o.* into stored from flowme_private.tu_ops_v1 o where o.owner_id = actor and o.op_id = op->>'opId';
        if found then
          if stored.payload <> op then raise exception using errcode = 'TU001', message = 'idempotency-conflict'; end if;
          result_name := stored.result;
          effect_value := stored.effect;
          if result_name='rejected' then raise exception using errcode='TU001',message=coalesce(effect_value->>'reason','internal'); end if;
        else
          current_seq := current_seq + 1;
          if not flowme_private.tu_millis_internal_v1(op->'at') then raise exception using errcode = 'TU001', message = 'shape'; end if;
          outcome := flowme_private.tu_operation_internal_v1(op, pg_catalog.jsonb_build_object(
            's', current_seq, 't', least((op->'at')::bigint, now_ms), 'd', batch->>'deviceId'));
          -- Cascading folder membership changes occupy separate cursors so pull pages stay bounded.
          current_seq:=greatest(current_seq,(outcome->>'high')::bigint);
          result_name := outcome->>'result';
          effect_value := outcome->'effect';
          -- Count once per entity type in a batch. The account lock serializes quota checks.
          if op->>'kind' = 'task.put' or outcome->'createdTask' = 'true'::jsonb then
            if task_count is null then select pg_catalog.count(*) into task_count from flowme_private.tu_tasks_v1 t where t.owner_id = actor;
            else task_count := task_count + 1; end if;
            if task_count > 50000 then raise exception using errcode = 'TU001', message = 'limit'; end if;
          elsif op->>'kind' = 'folder.put' then
            if folder_count is null then select pg_catalog.count(*) into folder_count from flowme_private.tu_folders_v1 f where f.owner_id = actor;
            else folder_count := folder_count + 1; end if;
            if folder_count > 1000 then raise exception using errcode = 'TU001', message = 'limit'; end if;
          end if;
          insert into flowme_private.tu_ops_v1 (owner_id,op_id,cmd_id,batch_id,epoch,seq,device_id,kind,entity_id,payload,result,effect,client_at)
            values (actor,op->>'opId',command->>'cmdId',batch->>'batchId',account.epoch,current_seq,batch->>'deviceId',
              op->>'kind',op->>'id',op,result_name,effect_value,pg_catalog.to_timestamp((op->'at')::double precision / 1000));
        end if;
        command_results := command_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
          'opId',op->>'opId','result',result_name,'reason',effect_value->>'reason','conflictId',effect_value->>'conflictId')));
      end loop;
    exception when others then
      -- The subtransaction rolled back its writes. PL/pgSQL variables still hold the attempted values.
      if sqlstate <> 'TU001' then raise log 'flowme tu_apply command SQLSTATE %', sqlstate; end if;
      current_seq := seq_at_start;
      task_count := tasks_at_start;
      folder_count := folders_at_start;
      command_results := '[]'::jsonb;
      reason_name := case when sqlstate = 'TU001' then sqlerrm else 'internal' end;
      for op in select item from pg_catalog.jsonb_array_elements(command->'ops') as entries(item) loop
        insert into flowme_private.tu_ops_v1 (owner_id,op_id,cmd_id,batch_id,epoch,seq,device_id,kind,entity_id,payload,result,effect,client_at)
          values (actor,op->>'opId',command->>'cmdId',batch->>'batchId',account.epoch,seq_at_start,batch->>'deviceId',
            op->>'kind',op->>'id',op,'rejected',pg_catalog.jsonb_build_object('reason',reason_name),
            case when flowme_private.tu_millis_internal_v1(op->'at') then pg_catalog.to_timestamp((op->'at')::double precision / 1000) end)
          on conflict (owner_id,op_id) do nothing;
        if found then logged_rejection := true; end if;
        command_results := command_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'opId',op->>'opId','result','rejected','reason',reason_name));
      end loop;
    end;
    all_results := all_results || command_results;
  end loop;
  -- A new rejection writes a receipt without consuming a sequence number. Exact replays write neither.
  update flowme_private.tu_accounts_v1 a set seq = current_seq, updated_at = pg_catalog.now()
    where a.owner_id = actor and (a.seq <> current_seq or logged_rejection);
  page := flowme_private.tu_page_internal_v1((batch->'cursor')::bigint, current_seq, 500, true);
  return pg_catalog.jsonb_build_object('ok',true,'value',pg_catalog.jsonb_build_object(
    'epoch',account.epoch,'seq',current_seq,'results',all_results,'changed',page->'rows',
    'pullNeeded',page->'rows' = 'null'::jsonb,'conflicts',page->'conflicts'));
exception when others then
  raise log 'flowme tu_apply SQLSTATE %', sqlstate;
  return '{"ok":false,"reason":"unavailable"}'::jsonb;
end;
 $tu_apply$;

drop function flowme_private.tu_dispatch_stage3(jsonb,jsonb);
drop function flowme_private.tu_family_stage3(jsonb,jsonb);
drop function flowme_private.tu_purge_stage3(bigint);
drop function flowme_private.tu_matches_stage3(jsonb,date);
drop function flowme_private.tu_repeat_valid_stage3(jsonb);
drop function flowme_private.tu_write_stage3(text,jsonb);
drop function flowme_private.tu_read_stage3(text,text);
drop table flowme_private.tu_day_memos_v1;
drop table flowme_private.tu_occurrences_v1;
drop table flowme_private.tu_repeats_v1;
alter table flowme_private.tu_accounts_v1 drop column settings_seq, drop column settings_at;
commit;
