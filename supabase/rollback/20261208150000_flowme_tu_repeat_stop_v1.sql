-- Rollback of 20261208150000_flowme_tu_repeat_stop_v1, the first step back after the next15 SQL line (this → fix rollback → item 6 teardown → alarm 90):
-- tu_apply_internal_v1, tu_anchor_series_op_v1 and tu_flow_publish_v1/v2 back to their next15 bodies. No row depends on
-- them: it can run at any time. After it, a repeat.delete goes to the trash whatever the repeat holds (as next15), an undo on
-- v1 may trash a repeat holding a record again, 휴지통 비우기 takes a trashed one holding a record, a Flow write may trash
-- one, or a task holding one as its step becomes a repeat again, and an 이정표 move may cut today's round; a delete may
-- take another device's records it never read, 휴지통 비우기 may take a live task under one it takes, and a task may be
-- put under one in the trash. Repeats this stopped or brought back, and tasks it kept or took off a parent, stay so (a stop
-- is an ordinary state). Same signatures, attributes, owners and ACLs.
-- md5 of prosrc (\r removed): after → next15 state
--   tu_apply_internal_v1(text,text,boolean)              fe00f0f1a61ec75f111b7f68f7830915  →  f03faa0ea1cd96d8f33e956cabf15b2b
--   tu_anchor_series_op_v1(jsonb,jsonb)                  059e7b3f44f7f4619841100b44032ed9  →  86a0d5956d8beb0a868250c433cd27d9
--   tu_flow_publish_v1(text,text)                        1056e27d4b643bbff96265a980f7869a  →  b822a4a8ecb0efac2f98649b5a0e68f6
--   tu_flow_publish_v2(text,text)                        56ff67a4e2954fd32dc3fe3fceda222b  →  0b8732d60220da4d560e29013c425b5b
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
      ('tu_apply_internal_v1(text,text,boolean)','fe00f0f1a61ec75f111b7f68f7830915','f03faa0ea1cd96d8f33e956cabf15b2b'),
      ('tu_anchor_series_op_v1(jsonb,jsonb)','059e7b3f44f7f4619841100b44032ed9','86a0d5956d8beb0a868250c433cd27d9'),
      ('tu_flow_publish_v1(text,text)','1056e27d4b643bbff96265a980f7869a','b822a4a8ecb0efac2f98649b5a0e68f6'),
      ('tu_flow_publish_v2(text,text)','56ff67a4e2954fd32dc3fe3fceda222b','0b8732d60220da4d560e29013c425b5b'),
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

create or replace function flowme_private.tu_anchor_series_op_v1(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path=''
as $series$
declare
  actor uuid:=auth.uid(); kind text:=op->>'kind'; sid text:=op->>'id'; r jsonb:=op->'row'; base_seq bigint;
  prior flowme_private.tu_anchor_series_v1%rowtype; had_prior boolean;
  n_folder text; n_anchor text; n_projection text; n_count integer; n_until jsonb; n_origin jsonb;
begin
  -- Shape first (the same checks as isTuOp in lib/flow/task-unit/model/wire.ts: series.put / series.delete /
  -- series.restore), then the decision of anchorSeriesDecision in model/anchor-series.ts.
  if kind='series.put' then
    if not flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at','base','row'])
       or not flowme_private.tu_uint_internal_v1(op->'base')
       or not flowme_private.tu_keys_internal_v1(r,array['folder_id','anchor_task_id','anchor_title','start_unit','start_offset',
         'end_count','until_offset','projection_id','origin','ext','definition'])
       or not (r->'folder_id'='null'::jsonb or flowme_private.tu_text_internal_v1(r->'folder_id',1,160) and (r->'folder_id')#>>'{}' ~ '[^[:space:]]') or not (r->'anchor_task_id'='null'::jsonb or flowme_private.tu_text_internal_v1(r->'anchor_task_id',1,160) and (r->'anchor_task_id')#>>'{}' ~ '[^[:space:]]') or not (r->'projection_id'='null'::jsonb or flowme_private.tu_text_internal_v1(r->'projection_id',1,160) and (r->'projection_id')#>>'{}' ~ '[^[:space:]]')
       or not flowme_private.tu_text_internal_v1(r->'anchor_title',1,2000) or r->>'anchor_title' ~ '[\r\n]'
       or jsonb_typeof(r->'start_unit') is distinct from 'string' or r->>'start_unit' not in ('day','week','month','monthday')
       or not (case when jsonb_typeof(r->'start_offset')='number' and (r->'start_offset')::text ~ '^-?[0-9]{1,7}$' then ((r->'start_offset')::text)::integer between -36500 and 36500 else false end)
       or not (r->'end_count'='null'::jsonb or flowme_private.tu_uint_internal_v1(r->'end_count') and (r->>'end_count')::numeric between 1 and 1000000)
       or not (r->'until_offset'='null'::jsonb or (case when jsonb_typeof(r->'until_offset')='number' and (r->'until_offset')::text ~ '^-?[0-9]{1,7}$' then ((r->'until_offset')::text)::integer between -36500 and 36500 else false end)
         or flowme_private.tu_keys_internal_v1(r->'until_offset',array['months','days'],array['first'])
           and (case when jsonb_typeof(r#>'{until_offset,months}')='number' and (r#>'{until_offset,months}')::text ~ '^-?[0-9]{1,7}$' then ((r#>'{until_offset,months}')::text)::integer between -1200 and 1200 else false end) and (case when jsonb_typeof(r#>'{until_offset,days}')='number' and (r#>'{until_offset,days}')::text ~ '^-?[0-9]{1,7}$' then ((r#>'{until_offset,days}')::text)::integer between -36500 and 36500 else false end)
           and (not (r->'until_offset') ? 'first' or r#>'{until_offset,first}'='true'::jsonb))
       or r->'end_count'<>'null'::jsonb and r->'until_offset'<>'null'::jsonb
       or jsonb_typeof(r->'ext') is distinct from 'object'
       or jsonb_typeof(r->'definition') is distinct from 'object' or (r->'definition') ?| array['start_date','ends','folder_id']
       or flowme_private.tu_repeat_valid_stage3((r->'definition')||jsonb_build_object('start_date','2000-01-01','ends',jsonb_build_object('kind','none'))) is not true then
      raise exception using errcode='TU001',message='shape';
    end if;
  elsif kind='series.delete' then
    if not flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at','base','deleteBatch'])
       or not flowme_private.tu_uint_internal_v1(op->'base') or not flowme_private.tu_text_internal_v1(op->'deleteBatch',1,160) then
      raise exception using errcode='TU001',message='shape';
    end if;
  elsif kind='series.restore' then
    if not flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at','deleteBatch'])
       or not flowme_private.tu_text_internal_v1(op->'deleteBatch',1,160) then
      raise exception using errcode='TU001',message='shape';
    end if;
  else
    raise exception using errcode='TU001',message='shape';
  end if;
  if sid !~ '^series-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception using errcode='TU001',message='id';
  end if;
  select * into prior from flowme_private.tu_anchor_series_v1 s where s.owner_id=actor and s.id=sid for update;
  had_prior:=found;
  if kind='series.restore' then
    if not had_prior then raise exception using errcode='TU001',message='missing'; end if;
    if prior.deleted_at is null or prior.delete_batch is distinct from op->>'deleteBatch' then return '{"result":"noop"}'::jsonb; end if;
    -- r3 rule 7: a rule brought back that no live repeat shows counts against the limit (as a new one, below).
    if not exists(select 1 from flowme_private.tu_repeats_v1 p where p.owner_id=actor and p.id=prior.projection_id and p.deleted_at is null)
       and ((select pg_catalog.count(*) from flowme_private.tu_repeats_v1 p where p.owner_id=actor and p.deleted_at is null)
       + (select pg_catalog.count(*) from flowme_private.tu_anchor_series_v1 s where s.owner_id=actor and s.deleted_at is null
          and not exists(select 1 from flowme_private.tu_repeats_v1 p where p.owner_id=actor and p.id=s.projection_id and p.deleted_at is null)))>=5000 then
      raise exception using errcode='TU001',message='limit';
    end if;
    update flowme_private.tu_anchor_series_v1 s set deleted_at=null,delete_batch=null,seq=(mark->>'s')::bigint,at_ms=(mark->>'t')::bigint,
      device_id=mark->>'d',updated_at=now() where s.owner_id=actor and s.id=sid;
    return '{"result":"applied"}'::jsonb;
  end if;
  base_seq:=(op->>'base')::bigint;
  if kind='series.delete' then
    if not had_prior then raise exception using errcode='TU001',message='missing'; end if;
    if prior.deleted_at is not null then return '{"result":"noop"}'::jsonb; end if;
    -- Another device changed it after this one read it: the command fails whole.
    if prior.seq>base_seq and prior.device_id<>mark->>'d' then raise exception using errcode='TU001',message='exists'; end if;
    update flowme_private.tu_anchor_series_v1 s set deleted_at=now(),delete_batch=op->>'deleteBatch',seq=(mark->>'s')::bigint,
      at_ms=(mark->>'t')::bigint,device_id=mark->>'d',updated_at=now() where s.owner_id=actor and s.id=sid;
    return '{"result":"applied"}'::jsonb;
  end if;
  -- series.put: base 0 makes the row (an id in use, even deleted, is 'exists'); otherwise base is the seq the writer read.
  if had_prior and (prior.deleted_at is not null or prior.seq>base_seq and prior.device_id<>mark->>'d') or not had_prior and base_seq<>0 then
    raise exception using errcode='TU001',message='exists';
  end if;
  n_folder:=r->>'folder_id'; n_anchor:=r->>'anchor_task_id'; n_projection:=r->>'projection_id';
  n_count:=(r->>'end_count')::integer; n_until:=nullif(r->'until_offset','null'::jsonb); n_origin:=nullif(r->'origin','null'::jsonb);
  -- r5 rule 2 (Codex r4 P0-04): a series keeps the folder and the 이정표 it was made with; a put that changes either is refused.
  if had_prior and (prior.folder_id is distinct from n_folder or prior.anchor_task_id is distinct from n_anchor) then
    raise exception using errcode='TU001',message='shape';
  end if;
  if n_folder is not null and not exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=n_folder and f.deleted_at is null) then
    raise exception using errcode='TU001',message='folder-missing';
  end if;
  -- A new series counts from a live task (r5 rule 1: the guard trigger keeps it live while the series is).
  if not had_prior and n_anchor is not null
     and not exists(select 1 from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=n_anchor and t.deleted_at is null) then
    raise exception using errcode='TU001',message='missing';
  end if;
  if n_projection is not null and not exists(select 1 from flowme_private.tu_repeats_v1 p where p.owner_id=actor and p.id=n_projection and p.deleted_at is null) then
    raise exception using errcode='TU001',message='missing';
  end if;
  -- A projection the put lets go of must not be a deleted repeat holding a record: neither a date change nor an undo hides
  -- another device's records (the app stops such a repeat instead, compute/anchor-series-rule.ts).
  if had_prior and prior.projection_id is not null and prior.projection_id is distinct from n_projection
     and exists(select 1 from flowme_private.tu_repeats_v1 p where p.owner_id=actor and p.id=prior.projection_id and p.deleted_at is not null)
     and (exists(select 1 from flowme_private.tu_occurrences_v1 o where o.owner_id=actor and o.repeat_id=prior.projection_id and o.deleted_at is null)
       or exists(select 1 from flowme_private.tu_record_notes_v1 n where n.owner_id=actor and n.target_type='repeat' and n.target_id=prior.projection_id and n.deleted_at is null)
       or exists(select 1 from flowme_private.tu_time_blocks_v1 k where k.owner_id=actor and k.target_type='repeat' and k.target_id=prior.projection_id and k.deleted_at is null)) then
    raise exception using errcode='TU001',message='exists';
  end if;
  -- Codex r1 FIX 7: a put that places the series again carries ext.done, the rounds done or skipped on its repeats as the
  -- writer counted them (its count left is end_count minus those). Another device's done or skip since: the command fails
  -- whole, as for a newer series row (규칙 10).
  if had_prior and prior.projection_id is distinct from n_projection and (r->'ext') ? 'done'
     and (r#>>'{ext,done}') is distinct from (select pg_catalog.count(*)::text from flowme_private.tu_occurrences_v1 o
       where o.owner_id=actor and o.deleted_at is null and o.status in ('done','skipped')
         and (o.repeat_id=prior.projection_id or o.repeat_id in (select pg_catalog.jsonb_array_elements_text(case when pg_catalog.jsonb_typeof(r#>'{ext,past}')='array' then r#>'{ext,past}' else '[]'::jsonb end)))) then
    raise exception using errcode='TU001',message='exists';
  end if;
  -- FLOW-A2-SPEC 2-1 규칙 12 (r3 rule 7, Codex r2 #17): one count of active rules everywhere (series op, Flow import,
  -- restore; anchorSeriesDecision and activeRuleCount in model/anchor-series-ops.ts): live repeats, and live series no live
  -- repeat shows. A new series whose projection is not a live repeat adds one; past 5,000 it is refused.
  if not had_prior and (n_projection is null or not exists(select 1 from flowme_private.tu_repeats_v1 p where p.owner_id=actor and p.id=n_projection and p.deleted_at is null))
     and ((select pg_catalog.count(*) from flowme_private.tu_repeats_v1 p where p.owner_id=actor and p.deleted_at is null)
       + (select pg_catalog.count(*) from flowme_private.tu_anchor_series_v1 s where s.owner_id=actor and s.deleted_at is null
          and not exists(select 1 from flowme_private.tu_repeats_v1 p where p.owner_id=actor and p.id=s.projection_id and p.deleted_at is null)))>=5000 then
    raise exception using errcode='TU001',message='limit';
  end if;
  if had_prior and prior.folder_id is not distinct from n_folder and prior.anchor_task_id is not distinct from n_anchor
     and prior.anchor_title=r->>'anchor_title' and prior.start_unit=r->>'start_unit' and prior.start_offset=(r->>'start_offset')::integer
     and prior.end_count is not distinct from n_count and prior.until_offset is not distinct from n_until and prior.definition=r->'definition'
     and prior.projection_id is not distinct from n_projection and prior.origin is not distinct from n_origin and prior.ext=r->'ext' then
    return '{"result":"noop"}'::jsonb;
  end if;
  insert into flowme_private.tu_anchor_series_v1(owner_id,id,folder_id,anchor_task_id,anchor_title,start_unit,start_offset,end_count,until_offset,
      definition,projection_id,origin,ext,seq,at_ms,device_id)
    values(actor,sid,n_folder,n_anchor,r->>'anchor_title',r->>'start_unit',(r->>'start_offset')::integer,n_count,n_until,
      r->'definition',n_projection,n_origin,r->'ext',(mark->>'s')::bigint,(mark->>'t')::bigint,mark->>'d')
    on conflict(owner_id,id) do update set folder_id=excluded.folder_id,anchor_task_id=excluded.anchor_task_id,anchor_title=excluded.anchor_title,
      start_unit=excluded.start_unit,start_offset=excluded.start_offset,end_count=excluded.end_count,until_offset=excluded.until_offset,
      definition=excluded.definition,projection_id=excluded.projection_id,origin=excluded.origin,ext=excluded.ext,seq=excluded.seq,
      at_ms=excluded.at_ms,device_id=excluded.device_id,updated_at=now(),deleted_at=null,delete_batch=null;
  return '{"result":"applied"}'::jsonb;
end;
$series$;
revoke all on function flowme_private.tu_anchor_series_op_v1(jsonb,jsonb) from public,anon,authenticated,service_role;

create or replace function flowme_private.tu_flow_publish_v1(command_text text,proof text)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=off
as $write$
declare
 actor uuid:=auth.uid(); secret_bytes bytea; c jsonb; p jsonb; data_rows jsonb; request_hash text; receipt_key text;
 account_row flowme_private.tu_accounts_v1%rowtype; prior flowme_private.tu_ops_v1%rowtype; key_flow text; key_ver text; next_seq bigint;
begin
 if actor is null or flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
 if command_text is null or octet_length(command_text)>16000000 or proof is null or proof !~ '^[0-9a-f]{64}$' then return '{"ok":false,"reason":"invalid"}';end if;
 select k.secret_key into secret_bytes from flowme_private.alpha_command_signing_keys_v1 k where k.id;
 if secret_bytes is null or encode(extensions.hmac(convert_to(actor::text||E'\nflowme-tu-flow/1\n'||command_text,'UTF8'),secret_bytes,'sha256'),'hex')<>proof then return '{"ok":false,"reason":"invalid"}';end if;
 c:=command_text::jsonb;p:=c->'plan';data_rows:=p->'rows';request_hash:=c->>'hash';receipt_key:='flow-action-'||(c->>'requestId');
 if coalesce(c->>'requestId','') !~ '^[A-Za-z0-9_-]{1,140}$' or coalesce(request_hash,'') !~ '^[0-9a-f]{64}$'
 or p->>'to' is null or coalesce(c->>'kind','') not in
 ('draft.create','draft.save','draft.discard','flow.publish','flow.withdraw','link.create','import.create','import.again','import.pause','import.resume','import.anchor','import.move','import.undo','import.restore','import.resetPush')
 then return '{"ok":false,"reason":"invalid"}';end if;
 select a.* into account_row from flowme_private.tu_accounts_v1 a where a.owner_id=actor for update;
 if not found or account_row.state<>'moved' then return '{"ok":false,"reason":"not-enabled"}';end if;
 if account_row.epoch is distinct from (p->>'epoch')::integer then return '{"ok":false,"reason":"epoch-mismatch"}';end if;
 select o.* into prior from flowme_private.tu_ops_v1 o where o.owner_id=actor and o.op_id=receipt_key;
 if found then
  if prior.payload->>'hash' is distinct from request_hash or prior.kind is distinct from c->>'kind' or prior.epoch<>account_row.epoch or prior.device_id<>'flow'
    then return '{"ok":false,"reason":"idempotency-conflict"}';end if;
  return jsonb_build_object('ok',true,'subject',actor,'replay',true);
 end if;
 next_seq:=(p->>'to')::bigint;
 if account_row.seq is distinct from (p->>'from')::bigint or next_seq<=account_row.seq then return '{"ok":false,"reason":"stale"}';end if;
 if c->>'kind' in ('import.create','import.again') then
  key_flow:=p#>>'{publication,id}';key_ver:=p#>>'{publication,version}';
  -- Lock the source through commit. A repeated run uses the importer's private copy while its source is public.
  perform 1 from flowme_private.tu_flows_v1 h join flowme_private.tu_flow_versions_v1 v
    on v.flow_id=h.id and v.id=h.current_version_id and v.status='published'
    where h.id=key_flow and not h.archived and (c->>'kind'='import.again' or h.current_version_id=key_ver) for share of h;
  if not found then return '{"ok":false,"reason":"not-found"}';end if;
 end if;
 -- 20261205120000 Flow 링크로 보내기 1단계, links only (the app's planFlow refuses both first): a link turned off never
 -- reopens and its current version never moves (a new link is a new Flow, a new address); a live link's current version
 -- never moves. Other Flows as before (a public Flow taken down takes a new 판 on the same Flow).
 if exists(select 1 from jsonb_populate_recordset(null::flowme_private.tu_flows_v1,data_rows->'heads') r
   join flowme_private.tu_flows_v1 h on h.owner_id=actor and h.id=r.id
   join flowme_private.tu_flow_versions_v1 v on v.owner_id=h.owner_id and v.flow_id=h.id and v.id=h.current_version_id
   where v.ext->>'visibility'='unlisted' and h.archived
     and (r.archived is not true or r.current_version_id is distinct from h.current_version_id))
 then return '{"ok":false,"reason":"withdrawn"}';end if;
 if exists(select 1 from jsonb_populate_recordset(null::flowme_private.tu_flows_v1,data_rows->'heads') r
   join flowme_private.tu_flows_v1 h on h.owner_id=actor and h.id=r.id
   join flowme_private.tu_flow_versions_v1 v on v.owner_id=h.owner_id and v.flow_id=h.id and v.id=h.current_version_id
   where v.ext->>'visibility'='unlisted' and r.current_version_id is distinct from h.current_version_id)
 then return '{"ok":false,"reason":"link-fixed"}';end if;
 delete from flowme_private.tu_flow_versions_v1 v where v.owner_id=actor and v.status='draft'
  and v.id in (select jsonb_array_elements_text(p->'removedDrafts'));
 insert into flowme_private.tu_flows_v1(owner_id,id,source_folder_id,current_version_id,archived,derived_from,seq,created_at,updated_at)
  select actor,r.id,r.source_folder_id,r.current_version_id,r.archived,r.derived_from,r.seq,r.created_at,r.updated_at
  from jsonb_populate_recordset(null::flowme_private.tu_flows_v1,data_rows->'heads') r
  on conflict(owner_id,id) do update set source_folder_id=excluded.source_folder_id,current_version_id=excluded.current_version_id,archived=excluded.archived,derived_from=excluded.derived_from,seq=excluded.seq,updated_at=excluded.updated_at;
 insert into flowme_private.tu_flow_versions_v1(owner_id,id,flow_id,number,status,title,summary,anchor,steps,source,author_label,ext,seq,created_at,published_at)
  select actor,r.id,r.flow_id,r.number,r.status,r.title,r.summary,r.anchor,r.steps,r.source,r.author_label,r.ext,r.seq,r.created_at,r.published_at
  from jsonb_populate_recordset(null::flowme_private.tu_flow_versions_v1,data_rows->'versions') r
  on conflict(owner_id,id) do update set flow_id=excluded.flow_id,number=excluded.number,status=excluded.status,title=excluded.title,summary=excluded.summary,anchor=excluded.anchor,steps=excluded.steps,source=excluded.source,author_label=excluded.author_label,ext=excluded.ext,seq=excluded.seq,published_at=excluded.published_at;
 insert into flowme_private.tu_folders_v1(owner_id,id,parent_id,title,color,icon,end_date,pinned,sort_key,closed_on,source,ext,groups,seq,created_at,updated_at,deleted_at,delete_batch)
  select actor,r.id,r.parent_id,r.title,r.color,r.icon,r.end_date,r.pinned,r.sort_key,r.closed_on,r.source,r.ext,r.groups,r.seq,r.created_at,r.updated_at,r.deleted_at,r.delete_batch
  from jsonb_populate_recordset(null::flowme_private.tu_folders_v1,data_rows->'folders') r
  on conflict(owner_id,id) do update set parent_id=excluded.parent_id,title=excluded.title,color=excluded.color,icon=excluded.icon,end_date=excluded.end_date,pinned=excluded.pinned,sort_key=excluded.sort_key,closed_on=excluded.closed_on,source=excluded.source,ext=excluded.ext,groups=excluded.groups,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at,delete_batch=excluded.delete_batch;
 insert into flowme_private.tu_flow_imports_v1(owner_id,id,folder_id,flow_ref,anchor_date,items,paused_at,push_choice,seq,created_at,updated_at)
  select actor,r.id,r.folder_id,r.flow_ref,r.anchor_date,r.items,r.paused_at,r.push_choice,r.seq,r.created_at,r.updated_at
  from jsonb_populate_recordset(null::flowme_private.tu_flow_imports_v1,data_rows->'imports') r
  on conflict(owner_id,id) do update set folder_id=excluded.folder_id,flow_ref=excluded.flow_ref,anchor_date=excluded.anchor_date,items=excluded.items,paused_at=excluded.paused_at,push_choice=excluded.push_choice,seq=excluded.seq,updated_at=excluded.updated_at;
 insert into flowme_private.tu_tasks_v1(owner_id,id,parent_id,folder_id,title,memo,status,percent,done_on,do_unit,do_date,do_time,due_date,wait_since,sort_key,first_date,postpone_count,moved_by_hand,notify_off,repeat_from,origin,own_values,ext,groups,seq,created_at,updated_at,deleted_at,delete_batch)
  select actor,r.id,r.parent_id,r.folder_id,r.title,r.memo,r.status,r.percent,r.done_on,r.do_unit,r.do_date,r.do_time,r.due_date,r.wait_since,r.sort_key,r.first_date,r.postpone_count,r.moved_by_hand,r.notify_off,r.repeat_from,r.origin,r.own_values,r.ext,r.groups,r.seq,r.created_at,r.updated_at,r.deleted_at,r.delete_batch
  from jsonb_populate_recordset(null::flowme_private.tu_tasks_v1,data_rows->'tasks') r
  on conflict(owner_id,id) do update set parent_id=excluded.parent_id,folder_id=excluded.folder_id,title=excluded.title,memo=excluded.memo,status=excluded.status,percent=excluded.percent,done_on=excluded.done_on,do_unit=excluded.do_unit,do_date=excluded.do_date,do_time=excluded.do_time,due_date=excluded.due_date,wait_since=excluded.wait_since,sort_key=excluded.sort_key,first_date=excluded.first_date,postpone_count=excluded.postpone_count,moved_by_hand=excluded.moved_by_hand,notify_off=excluded.notify_off,repeat_from=excluded.repeat_from,origin=excluded.origin,own_values=excluded.own_values,ext=excluded.ext,groups=excluded.groups,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at,delete_batch=excluded.delete_batch;
 insert into flowme_private.tu_day_records_v1(owner_id,task_id,day,percent,moved_to,moved_unit,late_days,memo,do_time,done_subtask_ids,source,ext,at_ms,device_id,seq,created_at,updated_at,deleted_at)
  select actor,r.task_id,r.day,r.percent,r.moved_to,r.moved_unit,r.late_days,r.memo,r.do_time,r.done_subtask_ids,r.source,r.ext,r.at_ms,r.device_id,r.seq,r.created_at,r.updated_at,r.deleted_at
  from jsonb_populate_recordset(null::flowme_private.tu_day_records_v1,coalesce(data_rows->'dayRecords','[]'::jsonb)) r
  on conflict(owner_id,task_id,day) do update set percent=excluded.percent,moved_to=excluded.moved_to,moved_unit=excluded.moved_unit,late_days=excluded.late_days,memo=excluded.memo,do_time=excluded.do_time,done_subtask_ids=excluded.done_subtask_ids,source=excluded.source,ext=excluded.ext,at_ms=excluded.at_ms,device_id=excluded.device_id,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at;
 insert into flowme_private.tu_repeats_v1(owner_id,id,folder_id,title,memo,"time",checklist,rule,start_date,ends,stopped_on,prev_repeat_id,notify_off,origin,ext,groups,delete_batch,seq,created_at,updated_at,deleted_at,goal,own_values)
  select actor,r.id,r.folder_id,r.title,r.memo,r."time",r.checklist,r.rule,r.start_date,r.ends,r.stopped_on,r.prev_repeat_id,r.notify_off,r.origin,r.ext,r.groups,r.delete_batch,r.seq,r.created_at,r.updated_at,r.deleted_at,r.goal,coalesce(r.own_values,'{}'::jsonb)
  from jsonb_populate_recordset(null::flowme_private.tu_repeats_v1,data_rows->'repeats') r
  on conflict(owner_id,id) do update set goal=excluded.goal,own_values=excluded.own_values,folder_id=excluded.folder_id,title=excluded.title,memo=excluded.memo,"time"=excluded."time",checklist=excluded.checklist,rule=excluded.rule,start_date=excluded.start_date,ends=excluded.ends,stopped_on=excluded.stopped_on,prev_repeat_id=excluded.prev_repeat_id,notify_off=excluded.notify_off,origin=excluded.origin,ext=excluded.ext,groups=excluded.groups,delete_batch=excluded.delete_batch,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at;
 insert into flowme_private.tu_occurrences_v1(owner_id,repeat_id,day,status,percent,"time",title_snapshot,done_on,done_item_ids,detached_task_id,memo,ext,at_ms,device_id,seq,created_at,updated_at,deleted_at)
  select actor,r.repeat_id,r.day,r.status,r.percent,r."time",r.title_snapshot,r.done_on,r.done_item_ids,r.detached_task_id,r.memo,r.ext,r.at_ms,r.device_id,r.seq,r.created_at,r.updated_at,r.deleted_at
  from jsonb_populate_recordset(null::flowme_private.tu_occurrences_v1,data_rows->'occurrences') r
  on conflict(owner_id,repeat_id,day) do update set status=excluded.status,percent=excluded.percent,"time"=excluded."time",title_snapshot=excluded.title_snapshot,done_on=excluded.done_on,done_item_ids=excluded.done_item_ids,detached_task_id=excluded.detached_task_id,memo=excluded.memo,ext=excluded.ext,at_ms=excluded.at_ms,device_id=excluded.device_id,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at;

 update flowme_private.tu_accounts_v1 a set seq=next_seq,updated_at=statement_timestamp() where a.owner_id=actor;
 insert into flowme_private.tu_ops_v1(owner_id,op_id,cmd_id,batch_id,epoch,seq,device_id,kind,entity_id,payload,result,effect,client_at)
 values(actor,receipt_key,receipt_key,receipt_key,account_row.epoch,next_seq,'flow',c->>'kind',coalesce(p#>>'{outcome,flowId}',p#>>'{outcome,importId}'),
 jsonb_build_object('kind',c->>'kind','hash',request_hash),'applied',p->'outcome',null);
 if flowme_private.live_session_v1() is not true then raise insufficient_privilege;end if;
 return jsonb_build_object('ok',true,'subject',actor,'replay',false);
exception when insufficient_privilege then return '{"ok":false,"reason":"unauthenticated"}';
end;$write$;

create or replace function flowme_private.tu_flow_publish_v2(command_text text,proof text)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=off
as $write$
declare
 actor uuid:=auth.uid(); secret_bytes bytea; c jsonb; p jsonb; data_rows jsonb; request_hash text; receipt_key text;
 account_row flowme_private.tu_accounts_v1%rowtype; prior flowme_private.tu_ops_v1%rowtype; key_flow text; key_ver text; next_seq bigint;
begin
 if actor is null or flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
 if command_text is null or octet_length(command_text)>16000000 or proof is null or proof !~ '^[0-9a-f]{64}$' then return '{"ok":false,"reason":"invalid"}';end if;
 select k.secret_key into secret_bytes from flowme_private.alpha_command_signing_keys_v1 k where k.id;
 if secret_bytes is null or encode(extensions.hmac(convert_to(actor::text||E'\nflowme-tu-flow/1\n'||command_text,'UTF8'),secret_bytes,'sha256'),'hex')<>proof then return '{"ok":false,"reason":"invalid"}';end if;
 c:=command_text::jsonb;p:=c->'plan';data_rows:=p->'rows';request_hash:=c->>'hash';receipt_key:='flow-action-'||(c->>'requestId');
 if coalesce(c->>'requestId','') !~ '^[A-Za-z0-9_-]{1,140}$' or coalesce(request_hash,'') !~ '^[0-9a-f]{64}$'
 or p->>'to' is null or coalesce(c->>'kind','') not in
 ('draft.create','draft.save','draft.discard','flow.publish','flow.withdraw','link.create','import.create','import.again','import.pause','import.resume','import.anchor','import.move','import.undo','import.restore','import.resetPush')
 then return '{"ok":false,"reason":"invalid"}';end if;
 select a.* into account_row from flowme_private.tu_accounts_v1 a where a.owner_id=actor for update;
 if not found or account_row.state<>'moved' then return '{"ok":false,"reason":"not-enabled"}';end if;
 if account_row.epoch is distinct from (p->>'epoch')::integer then return '{"ok":false,"reason":"epoch-mismatch"}';end if;
 select o.* into prior from flowme_private.tu_ops_v1 o where o.owner_id=actor and o.op_id=receipt_key;
 if found then
  if prior.payload->>'hash' is distinct from request_hash or prior.kind is distinct from c->>'kind' or prior.epoch<>account_row.epoch or prior.device_id<>'flow'
    then return '{"ok":false,"reason":"idempotency-conflict"}';end if;
  return jsonb_build_object('ok',true,'subject',actor,'replay',true);
 end if;
 next_seq:=(p->>'to')::bigint;
 if account_row.seq is distinct from (p->>'from')::bigint or next_seq<=account_row.seq then return '{"ok":false,"reason":"stale"}';end if;
 if c->>'kind' in ('import.create','import.again') then
  key_flow:=p#>>'{publication,id}';key_ver:=p#>>'{publication,version}';
  -- Lock the source through commit. A repeated run uses the importer's private copy while its source is public.
  perform 1 from flowme_private.tu_flows_v1 h join flowme_private.tu_flow_versions_v1 v
    on v.flow_id=h.id and v.id=h.current_version_id and v.status='published'
    where h.id=key_flow and not h.archived and (c->>'kind'='import.again' or h.current_version_id=key_ver) for share of h;
  if not found then return '{"ok":false,"reason":"not-found"}';end if;
 end if;
 -- 20261205120000 Flow 링크로 보내기 1단계, links only (the app's planFlow refuses both first): a link turned off never
 -- reopens and its current version never moves (a new link is a new Flow, a new address); a live link's current version
 -- never moves. Other Flows as before (a public Flow taken down takes a new 판 on the same Flow).
 if exists(select 1 from jsonb_populate_recordset(null::flowme_private.tu_flows_v1,data_rows->'heads') r
   join flowme_private.tu_flows_v1 h on h.owner_id=actor and h.id=r.id
   join flowme_private.tu_flow_versions_v1 v on v.owner_id=h.owner_id and v.flow_id=h.id and v.id=h.current_version_id
   where v.ext->>'visibility'='unlisted' and h.archived
     and (r.archived is not true or r.current_version_id is distinct from h.current_version_id))
 then return '{"ok":false,"reason":"withdrawn"}';end if;
 if exists(select 1 from jsonb_populate_recordset(null::flowme_private.tu_flows_v1,data_rows->'heads') r
   join flowme_private.tu_flows_v1 h on h.owner_id=actor and h.id=r.id
   join flowme_private.tu_flow_versions_v1 v on v.owner_id=h.owner_id and v.flow_id=h.id and v.id=h.current_version_id
   where v.ext->>'visibility'='unlisted' and r.current_version_id is distinct from h.current_version_id)
 then return '{"ok":false,"reason":"link-fixed"}';end if;
 delete from flowme_private.tu_flow_versions_v1 v where v.owner_id=actor and v.status='draft'
  and v.id in (select jsonb_array_elements_text(p->'removedDrafts'));
 insert into flowme_private.tu_flows_v1(owner_id,id,source_folder_id,current_version_id,archived,derived_from,seq,created_at,updated_at)
  select actor,r.id,r.source_folder_id,r.current_version_id,r.archived,r.derived_from,r.seq,r.created_at,r.updated_at
  from jsonb_populate_recordset(null::flowme_private.tu_flows_v1,data_rows->'heads') r
  on conflict(owner_id,id) do update set source_folder_id=excluded.source_folder_id,current_version_id=excluded.current_version_id,archived=excluded.archived,derived_from=excluded.derived_from,seq=excluded.seq,updated_at=excluded.updated_at;
 insert into flowme_private.tu_flow_versions_v1(owner_id,id,flow_id,number,status,title,summary,anchor,steps,source,author_label,ext,seq,created_at,published_at)
  select actor,r.id,r.flow_id,r.number,r.status,r.title,r.summary,r.anchor,r.steps,r.source,r.author_label,r.ext,r.seq,r.created_at,r.published_at
  from jsonb_populate_recordset(null::flowme_private.tu_flow_versions_v1,data_rows->'versions') r
  on conflict(owner_id,id) do update set flow_id=excluded.flow_id,number=excluded.number,status=excluded.status,title=excluded.title,summary=excluded.summary,anchor=excluded.anchor,steps=excluded.steps,source=excluded.source,author_label=excluded.author_label,ext=excluded.ext,seq=excluded.seq,published_at=excluded.published_at;
 insert into flowme_private.tu_folders_v1(owner_id,id,parent_id,title,color,icon,end_date,pinned,sort_key,closed_on,source,ext,groups,seq,created_at,updated_at,deleted_at,delete_batch)
  select actor,r.id,r.parent_id,r.title,r.color,r.icon,r.end_date,r.pinned,r.sort_key,r.closed_on,r.source,r.ext,r.groups,r.seq,r.created_at,r.updated_at,r.deleted_at,r.delete_batch
  from jsonb_populate_recordset(null::flowme_private.tu_folders_v1,data_rows->'folders') r
  on conflict(owner_id,id) do update set parent_id=excluded.parent_id,title=excluded.title,color=excluded.color,icon=excluded.icon,end_date=excluded.end_date,pinned=excluded.pinned,sort_key=excluded.sort_key,closed_on=excluded.closed_on,source=excluded.source,ext=excluded.ext,groups=excluded.groups,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at,delete_batch=excluded.delete_batch;
 insert into flowme_private.tu_flow_imports_v1(owner_id,id,folder_id,flow_ref,anchor_date,items,paused_at,push_choice,seq,created_at,updated_at)
  select actor,r.id,r.folder_id,r.flow_ref,r.anchor_date,r.items,r.paused_at,r.push_choice,r.seq,r.created_at,r.updated_at
  from jsonb_populate_recordset(null::flowme_private.tu_flow_imports_v1,data_rows->'imports') r
  on conflict(owner_id,id) do update set folder_id=excluded.folder_id,flow_ref=excluded.flow_ref,anchor_date=excluded.anchor_date,items=excluded.items,paused_at=excluded.paused_at,push_choice=excluded.push_choice,seq=excluded.seq,updated_at=excluded.updated_at;
 insert into flowme_private.tu_tasks_v1(owner_id,id,parent_id,folder_id,title,memo,status,percent,done_on,do_unit,do_date,do_time,due_date,wait_since,sort_key,first_date,postpone_count,moved_by_hand,notify_off,repeat_from,origin,own_values,ext,groups,seq,created_at,updated_at,deleted_at,delete_batch)
  select actor,r.id,r.parent_id,r.folder_id,r.title,r.memo,r.status,r.percent,r.done_on,r.do_unit,r.do_date,r.do_time,r.due_date,r.wait_since,r.sort_key,r.first_date,r.postpone_count,r.moved_by_hand,r.notify_off,r.repeat_from,r.origin,r.own_values,r.ext,r.groups,r.seq,r.created_at,r.updated_at,r.deleted_at,r.delete_batch
  from jsonb_populate_recordset(null::flowme_private.tu_tasks_v1,data_rows->'tasks') r
  on conflict(owner_id,id) do update set parent_id=excluded.parent_id,folder_id=excluded.folder_id,title=excluded.title,memo=excluded.memo,status=excluded.status,percent=excluded.percent,done_on=excluded.done_on,do_unit=excluded.do_unit,do_date=excluded.do_date,do_time=excluded.do_time,due_date=excluded.due_date,wait_since=excluded.wait_since,sort_key=excluded.sort_key,first_date=excluded.first_date,postpone_count=excluded.postpone_count,moved_by_hand=excluded.moved_by_hand,notify_off=excluded.notify_off,repeat_from=excluded.repeat_from,origin=excluded.origin,own_values=excluded.own_values,ext=excluded.ext,groups=excluded.groups,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at,delete_batch=excluded.delete_batch;
 insert into flowme_private.tu_day_records_v1(owner_id,task_id,day,percent,moved_to,moved_unit,late_days,memo,do_time,done_subtask_ids,source,ext,at_ms,device_id,seq,created_at,updated_at,deleted_at)
  select actor,r.task_id,r.day,r.percent,r.moved_to,r.moved_unit,r.late_days,r.memo,r.do_time,r.done_subtask_ids,r.source,r.ext,r.at_ms,r.device_id,r.seq,r.created_at,r.updated_at,r.deleted_at
  from jsonb_populate_recordset(null::flowme_private.tu_day_records_v1,coalesce(data_rows->'dayRecords','[]'::jsonb)) r
  on conflict(owner_id,task_id,day) do update set percent=excluded.percent,moved_to=excluded.moved_to,moved_unit=excluded.moved_unit,late_days=excluded.late_days,memo=excluded.memo,do_time=excluded.do_time,done_subtask_ids=excluded.done_subtask_ids,source=excluded.source,ext=excluded.ext,at_ms=excluded.at_ms,device_id=excluded.device_id,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at;
 insert into flowme_private.tu_repeats_v1(owner_id,id,folder_id,title,memo,"time",checklist,rule,start_date,ends,stopped_on,prev_repeat_id,notify_off,origin,ext,groups,delete_batch,seq,created_at,updated_at,deleted_at,goal,own_values)
  select actor,r.id,r.folder_id,r.title,r.memo,r."time",r.checklist,r.rule,r.start_date,r.ends,r.stopped_on,r.prev_repeat_id,r.notify_off,r.origin,r.ext,r.groups,r.delete_batch,r.seq,r.created_at,r.updated_at,r.deleted_at,r.goal,coalesce(r.own_values,'{}'::jsonb)
  from jsonb_populate_recordset(null::flowme_private.tu_repeats_v1,data_rows->'repeats') r
  on conflict(owner_id,id) do update set goal=excluded.goal,own_values=excluded.own_values,folder_id=excluded.folder_id,title=excluded.title,memo=excluded.memo,"time"=excluded."time",checklist=excluded.checklist,rule=excluded.rule,start_date=excluded.start_date,ends=excluded.ends,stopped_on=excluded.stopped_on,prev_repeat_id=excluded.prev_repeat_id,notify_off=excluded.notify_off,origin=excluded.origin,ext=excluded.ext,groups=excluded.groups,delete_batch=excluded.delete_batch,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at;
 insert into flowme_private.tu_occurrences_v1(owner_id,repeat_id,day,status,percent,"time",title_snapshot,done_on,done_item_ids,detached_task_id,memo,ext,at_ms,device_id,seq,created_at,updated_at,deleted_at)
  select actor,r.repeat_id,r.day,r.status,r.percent,r."time",r.title_snapshot,r.done_on,r.done_item_ids,r.detached_task_id,r.memo,r.ext,r.at_ms,r.device_id,r.seq,r.created_at,r.updated_at,r.deleted_at
  from jsonb_populate_recordset(null::flowme_private.tu_occurrences_v1,data_rows->'occurrences') r
  on conflict(owner_id,repeat_id,day) do update set status=excluded.status,percent=excluded.percent,"time"=excluded."time",title_snapshot=excluded.title_snapshot,done_on=excluded.done_on,done_item_ids=excluded.done_item_ids,detached_task_id=excluded.detached_task_id,memo=excluded.memo,ext=excluded.ext,at_ms=excluded.at_ms,device_id=excluded.device_id,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at;

 -- 20261207130000 (날짜 미정 일정 보관): the series rows of the plan, as its other rows: an import's new series, and the ones
 -- 가져오기 되돌리기 / 다시 살리기 take along (server/flow-import.ts editImport plans them from tu_flow_read_v2's rows; the
 -- account seq check above refuses a plan read before another write, so no record written since is missed).
 insert into flowme_private.tu_anchor_series_v1(owner_id,id,folder_id,anchor_task_id,anchor_title,start_unit,start_offset,end_count,until_offset,definition,projection_id,origin,ext,seq,at_ms,device_id,created_at,updated_at,deleted_at,delete_batch)
  select actor,r.id,r.folder_id,r.anchor_task_id,r.anchor_title,r.start_unit,r.start_offset,r.end_count,r.until_offset,r.definition,r.projection_id,r.origin,r.ext,r.seq,r.at_ms,r.device_id,r.created_at,r.updated_at,r.deleted_at,r.delete_batch
  from jsonb_populate_recordset(null::flowme_private.tu_anchor_series_v1,coalesce(data_rows->'anchorSeries','[]'::jsonb)) r
  on conflict(owner_id,id) do update set folder_id=excluded.folder_id,anchor_task_id=excluded.anchor_task_id,anchor_title=excluded.anchor_title,start_unit=excluded.start_unit,start_offset=excluded.start_offset,end_count=excluded.end_count,until_offset=excluded.until_offset,definition=excluded.definition,projection_id=excluded.projection_id,origin=excluded.origin,ext=excluded.ext,seq=excluded.seq,at_ms=excluded.at_ms,device_id=excluded.device_id,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at,delete_batch=excluded.delete_batch;
 update flowme_private.tu_accounts_v1 a set seq=next_seq,updated_at=statement_timestamp() where a.owner_id=actor;
 insert into flowme_private.tu_ops_v1(owner_id,op_id,cmd_id,batch_id,epoch,seq,device_id,kind,entity_id,payload,result,effect,client_at)
 values(actor,receipt_key,receipt_key,receipt_key,account_row.epoch,next_seq,'flow',c->>'kind',coalesce(p#>>'{outcome,flowId}',p#>>'{outcome,importId}'),
 jsonb_build_object('kind',c->>'kind','hash',request_hash),'applied',p->'outcome',null);
 if flowme_private.live_session_v1() is not true then raise insufficient_privilege;end if;
 return jsonb_build_object('ok',true,'subject',actor,'replay',false);
exception when insufficient_privilege then return '{"ok":false,"reason":"unauthenticated"}';
end;$write$;

do $after$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_apply_internal_v1(text,text,boolean)');
  if got is distinct from 'f03faa0ea1cd96d8f33e956cabf15b2b' then raise exception 'BODY_DRIFT tu_apply_internal_v1(text,text,boolean) got %',got; end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_anchor_series_op_v1(jsonb,jsonb)');
  if got is distinct from '86a0d5956d8beb0a868250c433cd27d9' then raise exception 'BODY_DRIFT tu_anchor_series_op_v1(jsonb,jsonb) got %',got; end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_flow_publish_v1(text,text)');
  if got is distinct from 'b822a4a8ecb0efac2f98649b5a0e68f6' then raise exception 'BODY_DRIFT tu_flow_publish_v1(text,text) got %',got; end if;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_flow_publish_v2(text,text)');
  if got is distinct from '0b8732d60220da4d560e29013c425b5b' then raise exception 'BODY_DRIFT tu_flow_publish_v2(text,text) got %',got; end if;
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
