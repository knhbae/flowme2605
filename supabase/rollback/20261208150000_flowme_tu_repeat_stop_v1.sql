-- Rollback of 20261208150000_flowme_tu_repeat_stop_v1, the first step back after the next15 SQL line (this → fix rollback → item 6 teardown → alarm 90):
-- tu_apply_internal_v1 back to the fix's body. No row depends on it: it can run at any time. After it, a repeat.delete goes
-- to the trash whatever the repeat holds (as next15), and an undo on v1 may trash a repeat holding a record again. Repeats
-- this stopped stay stopped (a stop is an ordinary state). Same signature, attributes, owner and ACL.
-- md5 of prosrc (\r removed): after → next15 state
--   tu_apply_internal_v1(text,text,boolean)              4cfc5d894425f4fc3549bb946f71c496  →  f03faa0ea1cd96d8f33e956cabf15b2b
--   tu_apply_v1(text,text)                               b19082f2afa4f844e96fc2b6c1755188  →  b19082f2afa4f844e96fc2b6c1755188
--   tu_apply_v2(text,text)                               27af2be32d5309f39ffbf7857aa58ab0  →  27af2be32d5309f39ffbf7857aa58ab0
--   tu_time_block_op_v1(jsonb,jsonb)                     0b63df1f43d6e8e0f8fbc67cdd440fda  →  0b63df1f43d6e8e0f8fbc67cdd440fda
--   tu_operation_internal_v1(jsonb,jsonb)                df04b02ca482f8f34a9e7a9aa4360e64  →  df04b02ca482f8f34a9e7a9aa4360e64
--   tu_operation_internal_v2(jsonb,jsonb)                b4a3b6efce159b007ae2c66178e773f4  →  b4a3b6efce159b007ae2c66178e773f4
--   tu_page_internal_v2(bigint,bigint,integer,boolean)   cb64ad2763a201d3b2f8ba7824e54f60  →  cb64ad2763a201d3b2f8ba7824e54f60
--   tu_dispatch_stage3(jsonb,jsonb)                      6904f43bf34e4d7805321f6cddec379c  →  6904f43bf34e4d7805321f6cddec379c
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $guard$
declare r record; got text;
begin
  for r in select * from (values
      ('tu_apply_internal_v1(text,text,boolean)','4cfc5d894425f4fc3549bb946f71c496','f03faa0ea1cd96d8f33e956cabf15b2b'),
      ('tu_apply_v1(text,text)','b19082f2afa4f844e96fc2b6c1755188','b19082f2afa4f844e96fc2b6c1755188'),
      ('tu_apply_v2(text,text)','27af2be32d5309f39ffbf7857aa58ab0','27af2be32d5309f39ffbf7857aa58ab0'),
      ('tu_time_block_op_v1(jsonb,jsonb)','0b63df1f43d6e8e0f8fbc67cdd440fda','0b63df1f43d6e8e0f8fbc67cdd440fda'),
      ('tu_operation_internal_v1(jsonb,jsonb)','df04b02ca482f8f34a9e7a9aa4360e64','df04b02ca482f8f34a9e7a9aa4360e64'),
      ('tu_operation_internal_v2(jsonb,jsonb)','b4a3b6efce159b007ae2c66178e773f4','b4a3b6efce159b007ae2c66178e773f4'),
      ('tu_page_internal_v2(bigint,bigint,integer,boolean)','cb64ad2763a201d3b2f8ba7824e54f60','cb64ad2763a201d3b2f8ba7824e54f60'),
      ('tu_dispatch_stage3(jsonb,jsonb)','6904f43bf34e4d7805321f6cddec379c','6904f43bf34e4d7805321f6cddec379c')
    ) v(signature,base_md5,applied_md5) loop
    select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if got is distinct from r.base_md5 and got is distinct from r.applied_md5 then
      raise exception 'BASE_CHANGED % expected % or % got %',r.signature,r.base_md5,r.applied_md5,got;
    end if;
  end loop;
  if to_regclass('flowme_private.tu_record_notes_v1') is null or to_regclass('flowme_private.tu_time_blocks_v1') is null
     or to_regclass('flowme_private.tu_anchor_series_v1') is null then
    raise exception 'BASE_CHANGED a table this reads is missing (record notes, time blocks or item 6)';
  end if;
end;
$guard$;
create or replace function flowme_private.tu_apply_internal_v1(batch_text text, proof text, with_series boolean)
returns jsonb language plpgsql volatile security invoker set search_path = ''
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
  phase3_compound boolean;
  series_unknown boolean;
  all_results jsonb := '[]'::jsonb;
  page jsonb;
begin
  if actor is null or flowme_private.live_session_v1() is not true then
    return '{"ok":false,"reason":"unauthenticated"}'::jsonb;
  end if;
  if batch_text is null or pg_catalog.octet_length(batch_text) > 1000000 then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  if proof is null or proof !~ '^[0-9a-f]{64}$' then
    return '{"ok":false,"reason":"signing-config"}'::jsonb;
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
  if signing_key is null then return '{"ok":false,"reason":"signing-config"}'::jsonb; end if;
  if proof <> pg_catalog.encode(extensions.hmac(pg_catalog.convert_to(
      actor::text || E'\n' || 'flowme-tu-batch/1' || E'\n' || batch_text,'UTF8'), signing_key, 'sha256'),'hex') then
    return '{"ok":false,"reason":"signing-config"}'::jsonb;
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
    phase3_compound:=jsonb_array_length(command->'ops')>1 and (exists(select 1 from jsonb_array_elements(command->'ops') q where (q->>'kind' ~ '^(repeat|occ|memo|settings|stage3|trash)\.' or with_series and q->>'kind' like 'series.%'))
      -- 20261204100000 (묶음 v1.4): a command touching a task that holds an 이어진 날짜 (base, due_base) or is an 이정표 is
      -- all or nothing too, so an 이정표 move and the moves its link rule adds land together or not at all.
      or exists(select 1 from jsonb_array_elements(command->'ops') q join flowme_private.tu_tasks_v1 t on t.owner_id=actor and t.id=q->>'id'
        where q->>'kind' like 'task.%' and t.own_values ?| array['base','due_base','milestone'])
      -- 20261208120000 (fix1 P1-1): one 되돌리기 of several changes (store undoGroup) lands whole or not at all.
      or exists(select 1 from jsonb_array_elements(command->'ops') q where q ? 'undoOf' and q->>'kind'<>'task.move'));
    begin
      -- 20261207130000 (날짜 미정 일정 보관, FLOW-A2-SPEC 2-1 규칙 10): a command that changes an 이정표's date carries a
      -- series op for every live series counted from it. One that does not (an old screen, or a device that has not read
      -- them yet) is refused whole after its ops are tried, so no series keeps rounds placed from another date. Read before
      -- the ops run; ops already stored answer as stored. Mirrors seriesUnknown in lib/flow/task-unit/server/memory-backend.ts.
      -- 20261208120000: v1 (with_series false) reads no series row; the statement is planned only for v2.
      series_unknown:=false;
      if with_series then
        series_unknown:=exists(select 1 from pg_catalog.jsonb_array_elements(command->'ops') q
          join flowme_private.tu_tasks_v1 t on t.owner_id=actor and t.id=q->>'id'
          join flowme_private.tu_anchor_series_v1 s on s.owner_id=actor and s.anchor_task_id=t.id and s.deleted_at is null
          where q->>'kind'='task.move'
            and not exists(select 1 from flowme_private.tu_ops_v1 o where o.owner_id=actor and o.op_id=q->>'opId')
            and (t.do_unit is distinct from q#>>'{to,do_unit}' or pg_catalog.to_char(t.do_date,'YYYY-MM-DD') is distinct from q#>>'{to,do_date}')
            and not exists(select 1 from pg_catalog.jsonb_array_elements(command->'ops') x where x->>'kind' like 'series.%' and x->>'id'=s.id));
      end if;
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
          if with_series then
            outcome := flowme_private.tu_operation_internal_v2(op, pg_catalog.jsonb_build_object(
              's', current_seq, 't', least((op->'at')::bigint, now_ms), 'd', batch->>'deviceId'));
          else
            outcome := flowme_private.tu_operation_internal_v1(op, pg_catalog.jsonb_build_object(
              's', current_seq, 't', least((op->'at')::bigint, now_ms), 'd', batch->>'deviceId'));
          end if;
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
        -- 20261208120000 (fix4): a block op's kept-other is no failure (the block stays, quietly), so it never refuses the rest.
        if phase3_compound and (result_name='conflict' or result_name='kept-other' and op->>'kind' not like 'block.%') then
          raise exception using errcode='TU001',message='exists';
        end if;
        command_results := command_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
          'opId',op->>'opId','result',result_name,'reason',effect_value->>'reason','conflictId',effect_value->>'conflictId')));
      end loop;
      if series_unknown then raise exception using errcode='TU001',message='exists'; end if;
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
  if with_series then
    page := flowme_private.tu_page_internal_v2((batch->'cursor')::bigint, current_seq, 500, true);
  else
    page := flowme_private.tu_page_internal_v1((batch->'cursor')::bigint, current_seq, 500, true);
  end if;
  return pg_catalog.jsonb_build_object('ok',true,'value',pg_catalog.jsonb_build_object(
    'epoch',account.epoch,'seq',current_seq,'results',all_results,'changed',page->'rows',
    'pullNeeded',page->'rows' = 'null'::jsonb,'conflicts',page->'conflicts'));
exception when others then
  raise log 'flowme tu_apply SQLSTATE %', sqlstate;
  return '{"ok":false,"reason":"unavailable"}'::jsonb;
end;
 $tu_apply$;
revoke all on function flowme_private.tu_apply_internal_v1(text,text,boolean) from public,anon,authenticated,service_role;

do $after$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_apply_internal_v1(text,text,boolean)');
  if got is distinct from 'f03faa0ea1cd96d8f33e956cabf15b2b' then raise exception 'BODY_DRIFT tu_apply_internal_v1(text,text,boolean) got %',got; end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_apply_v1(text,text)');
  if got is distinct from 'b19082f2afa4f844e96fc2b6c1755188' then raise exception 'BODY_DRIFT tu_apply_v1(text,text) got %',got; end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_apply_v2(text,text)');
  if got is distinct from '27af2be32d5309f39ffbf7857aa58ab0' then raise exception 'BODY_DRIFT tu_apply_v2(text,text) got %',got; end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_time_block_op_v1(jsonb,jsonb)');
  if got is distinct from '0b63df1f43d6e8e0f8fbc67cdd440fda' then raise exception 'BODY_DRIFT tu_time_block_op_v1(jsonb,jsonb) got %',got; end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_operation_internal_v1(jsonb,jsonb)');
  if got is distinct from 'df04b02ca482f8f34a9e7a9aa4360e64' then raise exception 'BODY_DRIFT tu_operation_internal_v1(jsonb,jsonb) got %',got; end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_operation_internal_v2(jsonb,jsonb)');
  if got is distinct from 'b4a3b6efce159b007ae2c66178e773f4' then raise exception 'BODY_DRIFT tu_operation_internal_v2(jsonb,jsonb) got %',got; end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_page_internal_v2(bigint,bigint,integer,boolean)');
  if got is distinct from 'cb64ad2763a201d3b2f8ba7824e54f60' then raise exception 'BODY_DRIFT tu_page_internal_v2(bigint,bigint,integer,boolean) got %',got; end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_dispatch_stage3(jsonb,jsonb)');
  if got is distinct from '6904f43bf34e4d7805321f6cddec379c' then raise exception 'BODY_DRIFT tu_dispatch_stage3(jsonb,jsonb) got %',got; end if;
end;
$after$;
do $owner$
begin
  if (select count(distinct p.proowner) from pg_proc p where p.oid in (to_regprocedure('flowme_private.tu_apply_internal_v1(text,text,boolean)'),
      to_regprocedure('flowme_private.tu_apply_v1(text,text)'),to_regprocedure('flowme_private.tu_apply_v2(text,text)')))<>1 then
    raise exception 'APPLY_OWNER_DIFFERS: tu_apply_v1, tu_apply_v2 and tu_apply_internal_v1(text,text,boolean) need one owner';
  end if;
end;
$owner$;
commit;
