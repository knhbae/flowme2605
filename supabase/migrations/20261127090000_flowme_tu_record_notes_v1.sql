-- FlowMe TU: 진행 기록 '오늘 한 것' 한 줄 (ext.rec_values) — shared key registry for day records & repeat occurrences.
-- Not applied by this change; the operator backs up, dry-runs, then applies. Mirrors lib/flow/task-unit/model/record-extra.ts
-- (RECORD_KEYS, isValidRecordValues), model/wire.ts, model/progress.ts, model/conflict.ts, and model/stage3-decision.ts.
-- Needs 20261124140000 and 20261126160000.
--
-- Additive only. NO ALTER TABLE / NO new columns: values live in existing ext jsonb column (`ext.rec_values`) on both
-- flowme_private.tu_day_records_v1 and flowme_private.tu_occurrences_v1 (already serialized by pull, backup, and restore).
-- No RLS policy or grant changes (every replaced function keeps its privileges and the new helper is revoked from public,
-- anon, authenticated, service_role). Existing record.put / occ.put behaviour without rec_values is byte-identical.
-- Functions replaced (4):
--   tu_operation_before_flow_v1   record.put makes percent optional (dedicated note-only {base, day, rec_values}) and accepts 'rec_values'
--   tu_progress_stage2            validates rec_values via tu_record_values_valid_v1; accepts note-only shape without percent;
--                                 tracks separate ext.noteVer {s,d,t} for note conflict judgement; note-only edits leave task
--                                 and day value/version/device/time untouched; undo restores prior rec_values/noteVer and
--                                 tombstone checks ext.rec_values empty; forbids rec_values with undoOf
--   tu_move_effect_internal_v1    move-undo tombstone keeps day rows holding non-empty ext.rec_values
--   tu_dispatch_stage3            occ.put accepts optional rec_values validated by tu_record_values_valid_v1, writes/removes
--                                 ext.rec_values, guards concurrent note edits via separate ext.noteVer {s,d,t}, and leaves
--                                 at_ms/device_id/recVer untouched on note-only writes
-- New helper (no grants):
--   tu_record_values_valid_v1(jsonb)   single key registry validator shared by day records and repeat occurrences
-- Rollout note: deploy Step 1 (read-compat app with PROGRESS_NOTES_WRITE = false) before applying this migration and enabling writes.
-- Rollback: supabase/rollback/20261127090000_flowme_tu_record_notes_v1.sql (no DROP COLUMN, no data deletion; run before any rollback of 20261126160000).

begin;
set local lock_timeout='2s';

-- Stop unless every function to be replaced still has the deployed production body (or this change's own),
-- and the required 20261126160000 helpers are in place. \r is ignored.
do $base$
declare bad text;
begin
 select string_agg(e.f,', ' order by e.f) into bad from (values
  ('tu_operation_before_flow_v1',array['103ccd4a213f69227998836e89c77642','19c58fde96502e03da3d32a34b981a49']),
  ('tu_progress_stage2',array['4e7eb906627344da5811bbdfcf607283','fb57216fa2942064d82ecd89f6302c15']),
  ('tu_move_effect_internal_v1',array['285c46ba42cb0c994e3017beaa6d1311','de0260aa8c12cfe9394d8360d54d2b3a']),
  ('tu_dispatch_stage3',array['25dd38209b311797ba0020bc5760665c','a104f3752aa3e04443418a2bb7aae2a2'])
 ) e(f,ok) where not exists(select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
   where n.nspname='flowme_private' and p.proname=e.f and pg_catalog.md5(pg_catalog.replace(p.prosrc,E'\r',''))=any(e.ok));
 if bad is not null then raise exception 'BASE_CHANGED: %',bad; end if;
 if pg_catalog.to_regprocedure('flowme_private.tu_own_values_valid_v1(jsonb,boolean)') is null then
   raise exception 'BASE_CHANGED: 20261126160000 helpers missing';
 end if;
end;$base$;

-- Shared key registry validator for progress record values (오늘 한 것).
-- Mirrors RECORD_KEYS in lib/flow/task-unit/model/record-extra.ts; shared by tu_day_records_v1.ext.rec_values
-- (tu_progress_stage2) and tu_occurrences_v1.ext.rec_values (tu_dispatch_stage3).
-- Adding a future record field is a single row addition to the VALUES registry below.
create or replace function flowme_private.tu_record_values_valid_v1(val jsonb)
returns boolean language plpgsql immutable security invoker set search_path = ''
as $recval$
declare
  k text;
  v jsonb;
  ktype text;
  min_len integer;
  max_len integer;
  single_line boolean;
begin
  if pg_catalog.jsonb_typeof(val) <> 'object' then return false; end if;
  for k, v in select e.key, e.value from pg_catalog.jsonb_each(val) as e(key, value) loop
    select r.ktype, r.min_len, r.max_len, r.single_line
      into ktype, min_len, max_len, single_line
      from (values
        ('note', 'text', 1, 300, true)
      ) as r(key, ktype, min_len, max_len, single_line)
     where r.key = k;
    if not found then return false; end if;
    if ktype = 'text' then
      if not flowme_private.tu_text_internal_v1(v, min_len, max_len) then return false; end if;
      if single_line and (v #>> '{}') ~ U&'[\0001-\001F\007F-\009F]' then return false; end if;
    else
      return false;
    end if;
  end loop;
  return true;
end;
$recval$;
revoke all on function flowme_private.tu_record_values_valid_v1(jsonb) from public, anon, authenticated, service_role;

create or replace function flowme_private.tu_operation_before_flow_v1(op jsonb, mark jsonb)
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
  -- 20261124140000 r8 (Codex r6d, 총괄 11/25): a re-apply after the rollback voids every undo receipt issued before it
  -- (tu_undo_floor_v1): such an undo changes nothing (kept-other). Every undo kind (record.put, task.move, conflict.reopen,
  -- stage3.undo) passes here.
  if op ? 'undoOf' and exists(select 1 from flowme_private.tu_ops_v1 o where o.owner_id=actor and o.op_id=op->>'undoOf'
       and o.server_at<flowme_private.tu_undo_floor_v1()) then
    return '{"result":"kept-other"}'::jsonb;
  end if;
  if kind_name in ('repeat.put','repeat.stop','repeat.split','repeat.delete','repeat.restore','occ.put','memo.put','memo.set','memo.delete','memo.restore','settings.set','stage3.undo','trash.purge') then
    return flowme_private.tu_dispatch_stage3(op,mark);
  end if;
  if kind_name in ('task.delete','task.restore') then return flowme_private.tu_family_stage3(op,mark);end if;
  case kind_name
    when 'task.put','folder.put' then required := required || array['row'];
    when 'folder.set' then required:=required||array['base','value'];
    when 'folder.delete' then required:=required||array['base','withTasks','deleteBatch'];
    when 'folder.restore' then optional:=array['deleteBatch'];
    when 'record.put' then required:=required||array['base','day']; optional:=array['percent','undoOf','amount','add','started','end','rec_values'];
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
  if kind_name in ('task.set','task.move') then
    answer:=flowme_private.tu_edit_internal_v1(op,mark,task);
    -- 20261124140000 (Neon review of 17819716, 총괄 11/25): a check with the value the task already has still writes the done
    -- mark, the record version an undo reads, so another device's undo leaves this device's 완료. A resent opId never gets here.
    if kind_name='task.set' and op->>'group'='done' and answer->>'result'='noop' then
      perform flowme_private.tu_write_internal_v1(task.id,'{}'::jsonb,pg_catalog.jsonb_build_object('done',mark),new_seq);
      return '{"result":"applied"}'::jsonb;
    end if;
    return answer;
  end if;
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

create or replace function flowme_private.tu_progress_stage2(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $progress$
-- 20261124140000 (기록 종류 v3, lib/flow/task-unit/model/progress.ts decideProgress) + 20261127090000 (진행 기록 '오늘 한 것' ext.rec_values):
-- record.put also takes amount, add, started {from,to}, end (full | partial | open), and rec_values (validated by tu_record_values_valid_v1).
-- A note-only rec_values write leaves task status/done_on/done_kind untouched; undo restores prior rec_values and tombstone checks rec_values empty.
declare
  actor uuid:=auth.uid(); tid text:=op->>'id'; n bigint:=(mark->>'s')::bigint;
  day_key date; pct integer; now_ms bigint:=(mark->>'t')::bigint;
  task flowme_private.tu_tasks_v1%rowtype;
  rec flowme_private.tu_day_records_v1%rowtype;
  original flowme_private.tu_ops_v1%rowtype;
  done_values jsonb; prev jsonb; revived boolean; tombstone boolean:=false;
  v3 boolean:=op ?| array['amount','add','started','end','rec_values'];
  additive boolean:=op ? 'add' and not op ? 'amount';
  stale boolean; ending text:=op->>'end';
  live boolean; goal jsonb; amt numeric; started timestamptz; kind text; st text; carried numeric; add_value numeric;
  e jsonb; cur_done jsonb; done_mark jsonb:=mark; writes_ending boolean:=true;
  prev_amount numeric; total numeric; day_change numeric; carry numeric; later_before jsonb:='[]'; b jsonb;
  r_day date; r_amount numeric; r_pct integer; r_next numeric; r_new_pct integer; r_ver bigint;
  rec_ver bigint; rec_rver bigint; t_ver bigint; w_at bigint:=now_ms; w_dev text:=mark->>'d'; w_ver jsonb; unmark boolean:=false;
  w_rver jsonb:=pg_catalog.to_jsonb((mark->>'s')::bigint); r_rver bigint;
  has_rv boolean:=op ? 'rec_values';
  prev_rv jsonb; next_rv jsonb; undo_rv jsonb; incoming_rv jsonb;
  prev_note_ver jsonb; next_note_ver jsonb; undo_note_ver jsonb;
  note_stale boolean:=false; pure_note_shape boolean:=false; unchanged_amount_with_note boolean:=false; note_only boolean:=false; undo_note_only boolean:=false;
begin
  if op->>'day' is null or not flowme_private.tu_date_internal_v1(op->'day')
     or (op ? 'percent' and (not flowme_private.tu_uint_internal_v1(op->'percent') or (op->>'percent')::numeric>100))
     or (not op ? 'percent' and (not op ? 'rec_values' or op ?| array['amount','add','started','end','undoOf'])) then
    raise exception using errcode='TU001',message='shape';
  end if;
  if (op ? 'amount' and flowme_private.tu_amount_valid_v1(op->'amount') is not true)
     or (op ? 'add' and flowme_private.tu_amount_delta_valid_v1(op->'add') is not true)
     or (op ? 'amount' and op ? 'add')
     or (op ? 'end' and coalesce(op->>'end','') not in ('full','partial','open'))
     or (op ? 'started' and not (flowme_private.tu_keys_internal_v1(op->'started',array['from','to'])
          and (op#>'{started,from}'='null'::jsonb)<>(op#>'{started,to}'='null'::jsonb)
          and (op#>'{started,from}'='null'::jsonb or flowme_private.tu_stamp_valid_v1(op#>'{started,from}'))
          and (op#>'{started,to}'='null'::jsonb or flowme_private.tu_stamp_valid_v1(op#>'{started,to}'))))
     or (op ? 'rec_values' and op->'rec_values'<>'null'::jsonb and flowme_private.tu_record_values_valid_v1(op->'rec_values') is not true)
     or (op ? 'undoOf' and v3) then raise exception using errcode='TU001',message='shape'; end if;
  day_key:=(op->>'day')::date; pct:=case when op ? 'percent' then (op->>'percent')::integer end;
  if day_key>(pg_catalog.now() at time zone 'UTC')::date+1 then raise exception using errcode='TU001',message='today'; end if;
  select t.* into task from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=tid;
  if not found then raise exception using errcode='TU001',message='missing'; end if;
  select r.* into rec from flowme_private.tu_day_records_v1 r where r.owner_id=actor and r.task_id=tid and r.day=day_key;
  rec_ver:=case when (rec.ext#>>'{version,row}')::bigint=rec.seq then (rec.ext#>>'{version,s}')::bigint else rec.seq end;
  rec_rver:=coalesce((rec.ext->>'recVer')::bigint,rec_ver);
  t_ver:=coalesce((task.ext->>'recVer')::bigint,(task.groups->'done'->>'s')::bigint,task.seq);
  live:=rec.task_id is not null and rec.deleted_at is null;
  goal:=case when pg_catalog.jsonb_typeof(task.own_values->'goal')='object' and task.own_values#>>'{goal,unit}'<>'%' then task.own_values->'goal' end;
  prev_rv:=case when live and pg_catalog.jsonb_typeof(rec.ext->'rec_values')='object' and rec.ext->'rec_values'<>'{}'::jsonb
    then rec.ext->'rec_values' else null end;
  prev_note_ver:=case
    when live and pg_catalog.jsonb_typeof(rec.ext->'noteVer')='object' then rec.ext->'noteVer'
    when live and pg_catalog.jsonb_typeof(rec.ext->'recValuesMark')='object' then
      pg_catalog.jsonb_build_object('s',rec.ext#>'{recValuesMark,s}','d',rec.ext#>'{recValuesMark,d}','t',rec.at_ms)
    when prev_rv is not null and rec.device_id is not null then
      pg_catalog.jsonb_build_object('s',rec_ver,'d',rec.device_id,'t',rec.at_ms)
    else null end;
  incoming_rv:=case when has_rv and pg_catalog.jsonb_typeof(op->'rec_values')='object' and op->'rec_values'<>'{}'::jsonb
    then op->'rec_values' else null end;
  note_stale:=coalesce((prev_note_ver->>'s')::bigint>(op->>'base')::bigint and prev_note_ver->>'d'<>mark->>'d',false);
  pure_note_shape:=not op ? 'undoOf' and has_rv and not op ? 'percent' and not op ?| array['amount','add','started','end'];
  unchanged_amount_with_note:=coalesce(has_rv and op ? 'amount' and live and rec.amount is not null and (op->>'amount')::numeric=rec.amount
    and not op ? 'end' and not op ? 'started',false);
  note_only:=pure_note_shape or coalesce(
    not op ? 'undoOf' and has_rv and not op ? 'end' and not op ? 'add' and not op ? 'started'
    and (not op ? 'amount' or unchanged_amount_with_note)
    and (goal is not null or (op->>'percent')::integer is not distinct from task.percent
      or (live and ((op->>'percent')::integer is not distinct from rec.percent
        or (rec.amount is not null and (op->>'percent')::numeric=rec.amount)))),false
  );
  stale:=coalesce(((task.groups->'done'->>'s')::bigint>(op->>'base')::bigint and task.groups->'done'->>'d'<>mark->>'d'
      and (task.groups->'done'->>'t')::bigint>now_ms),false)
    or coalesce((rec.deleted_at is null and rec_rver>(op->>'base')::bigint and rec.device_id<>mark->>'d' and rec.at_ms>now_ms),false);
  if not op ? 'undoOf' then
    if note_only then
      if note_stale then return '{"result":"kept-other"}'; end if;
    else
      if stale and not additive then return '{"result":"kept-other"}'; end if;
      if stale and additive then ending:=null; end if;
    end if;
  end if;
  amt:=case when live then rec.amount end; started:=case when live then rec.started_at end; kind:=case when live then rec.done_kind end;
  next_rv:=prev_rv;
  next_note_ver:=prev_note_ver;
  cur_done:=pg_catalog.jsonb_build_object('status',task.status,'percent',task.percent,'done_on',task.done_on);
  done_values:=cur_done; pct:=case when live then rec.percent end;
  prev:=pg_catalog.jsonb_build_object('day',day_key,'hadRecord',live,
    'percent',case when rec.deleted_at is null then rec.percent end,'done',cur_done,
    'amount',amt,'started_at',started,'done_kind',kind,'rec_values',prev_rv,'note_ver',prev_note_ver);
  if op ? 'undoOf' then
    select o.* into original from flowme_private.tu_ops_v1 o join flowme_private.tu_accounts_v1 ac on ac.owner_id=o.owner_id and ac.epoch=o.epoch
      where o.owner_id=actor and o.op_id=op->>'undoOf' and o.kind='record.put' and o.entity_id=tid and o.device_id=mark->>'d';
    if original.op_id is null or original.result not in ('applied','revived') or original.effect->>'day' is distinct from op->>'day'
       or original.effect ? 'undone_by' then raise exception using errcode='TU001',message='undo-missing'; end if;
    e:=original.effect;
    -- A record that revived a deleted task is not undone (r10): nothing is deleted again.
    if original.result='revived' then return '{"result":"kept-other"}'; end if;
    undo_note_only:=coalesce(e->'noteOnly'='true'::jsonb,false);
    if undo_note_only then
      if task.deleted_at is not null
         or (prev_note_ver->>'s')::bigint is distinct from (case when e ? 'noteS' then (e->>'noteS')::bigint else coalesce((e->>'s')::bigint,original.seq) end) then
        return '{"result":"kept-other"}';
      end if;
      update flowme_private.tu_ops_v1 o set effect=o.effect||pg_catalog.jsonb_build_object('undone_by',op->>'opId')
        where o.owner_id=actor and o.op_id=original.op_id;
      if e ? 'rec_values' then
        undo_rv:=case when pg_catalog.jsonb_typeof(e->'rec_values')='object' and e->'rec_values'<>'{}'::jsonb then e->'rec_values' else null end;
      else
        undo_rv:=prev_rv;
      end if;
      if e ? 'note_ver' then
        undo_note_ver:=case when pg_catalog.jsonb_typeof(e->'note_ver')='object' then e->'note_ver' else null end;
      elsif e ? 'rec_values_mark' then
        undo_note_ver:=case when pg_catalog.jsonb_typeof(e->'rec_values_mark')='object'
          then pg_catalog.jsonb_build_object('s',e#>'{rec_values_mark,s}','d',e#>'{rec_values_mark,d}','t',null) else null end;
      else
        undo_note_ver:=prev_note_ver;
      end if;
      next_rv:=undo_rv;
      w_at:=case when live then rec.at_ms end;
      w_dev:=case when live then rec.device_id end;
      w_rver:=pg_catalog.to_jsonb(case when live then rec_rver else 0 end);
      tombstone:=not (e->>'hadRecord')::boolean and rec.moved_unit is null and rec.memo is null and rec.do_time is null and rec.done_subtask_ids is null
        and pct is null and amt is null and started is null and kind is null and next_rv is null;
      next_note_ver:=case when tombstone then null else undo_note_ver end;
      if tombstone and e ? 's' and not e ? 'ver' then
        w_ver:=pg_catalog.jsonb_build_object('s',0,'row',n);
      elsif not tombstone and rec_ver is not distinct from coalesce((e->>'s')::bigint,original.seq) and e ? 'ver' then
        w_ver:=pg_catalog.jsonb_build_object('s',(e->>'ver')::bigint,'row',n);
      end if;
    else
      -- Only while nobody has changed the task's record state since the command: the task row's version is still the command's
      -- and no day row of the task has a newer one.
      -- A deleted task was changed since (the command left it live), whatever the versions say (a delete made while this
      -- migration was rolled back moves none).
      if task.deleted_at is not null or t_ver is distinct from coalesce((e->>'s')::bigint,original.seq)
         or exists(select 1 from flowme_private.tu_day_records_v1 r where r.owner_id=actor and r.task_id=tid
           and (case when (r.ext#>>'{version,row}')::bigint=r.seq then (r.ext#>>'{version,s}')::bigint else r.seq end)>coalesce((e->>'s')::bigint,original.seq)) then
        return '{"result":"kept-other"}'; end if;
      update flowme_private.tu_ops_v1 o set effect=o.effect||pg_catalog.jsonb_build_object('undone_by',op->>'opId')
        where o.owner_id=actor and o.op_id=original.op_id;
      -- Exactly as the command found it: the ending, the day record, every later day it moved, and the done mark.
      done_values:=e->'done'; pct:=(e->>'percent')::integer;
      if e ?| array['amount','started_at','done_kind'] then
        amt:=(e->>'amount')::numeric; started:=(e->>'started_at')::timestamptz; kind:=e->>'done_kind';
      end if;
      if e ? 'rec_values' then
        undo_rv:=case when pg_catalog.jsonb_typeof(e->'rec_values')='object' and e->'rec_values'<>'{}'::jsonb then e->'rec_values' else null end;
      else
        undo_rv:=prev_rv;
      end if;
      if e ? 'note_ver' then
        undo_note_ver:=case when pg_catalog.jsonb_typeof(e->'note_ver')='object' then e->'note_ver' else null end;
      elsif e ? 'rec_values_mark' then
        undo_note_ver:=case when pg_catalog.jsonb_typeof(e->'rec_values_mark')='object'
          then pg_catalog.jsonb_build_object('s',e#>'{rec_values_mark,s}','d',e#>'{rec_values_mark,d}','t',null) else null end;
      else
        undo_note_ver:=prev_note_ver;
      end if;
      next_rv:=undo_rv;
      tombstone:=not (e->>'hadRecord')::boolean and rec.moved_unit is null and rec.memo is null and rec.do_time is null and rec.done_subtask_ids is null
        and amt is null and started is null and kind is null and next_rv is null;
      next_note_ver:=case when tombstone then null else undo_note_ver end;
      -- The record version too: back to the command's before, or this undo's own for an effect that has none.
      w_rver:=coalesce(e->'rver',w_rver);
      for b in select x from pg_catalog.jsonb_array_elements(coalesce(e->'later','[]'::jsonb)) x loop
        update flowme_private.tu_day_records_v1 r set amount=(b->>1)::numeric,percent=(b->>2)::integer,seq=n,updated_at=pg_catalog.now(),
          ext=(r.ext-'version')||pg_catalog.jsonb_build_object('version',pg_catalog.jsonb_build_object('s',(b->>3)::bigint,'row',n))
            ||case when pg_catalog.jsonb_array_length(b)>4 then pg_catalog.jsonb_build_object('recVer',b->4) else '{}'::jsonb end
          where r.owner_id=actor and r.task_id=tid and r.day=(b->>0)::date;
      end loop;
      -- The record's writer and version as the command found them (effects from before Neon's review have none).
      if e ? 'ver' then
        w_at:=(e->>'at')::bigint; w_dev:=e->>'dev'; w_ver:=pg_catalog.jsonb_build_object('s',(e->>'ver')::bigint,'row',n);
      -- A day row the command made goes with version 0 ("none"), so the command before it can still be undone.
      elsif tombstone and e ? 's' then w_ver:=pg_catalog.jsonb_build_object('s',0,'row',n);
      end if;
      -- The done mark goes back; a task that had none has none again. An effect from before this migration names no mark: the
      -- undo writes its own.
      if pg_catalog.jsonb_typeof(e->'mark')='object' then done_mark:=e->'mark'; elsif e ? 'mark' then unmark:=true; end if;
    end if;
  else
    -- A timer starts or stops only while the stored start is still what this device saw (two devices stopping it count once).
    if op ? 'started' and started is distinct from (op#>>'{started,from}')::timestamptz then return '{"result":"kept-other"}'; end if;
    if note_only then
      writes_ending:=false;
      w_rver:=pg_catalog.to_jsonb(case when live then rec_rver else 0 end);
      if live then w_at:=rec.at_ms; w_dev:=rec.device_id; else w_at:=null; w_dev:=null; end if;
    else
      prev_amount:=(select r.amount from flowme_private.tu_day_records_v1 r where r.owner_id=actor and r.task_id=tid
        and r.day<day_key and r.deleted_at is null and r.amount is not null order by r.day desc limit 1);
      carried:=coalesce(amt,prev_amount);
      if not v3 then
        pct:=(op->>'percent')::integer;
        done_values:=pg_catalog.jsonb_build_object('status',case when pct=100 then 'done' else 'open' end,'percent',pct,
          'done_on',case when pct=100 then day_key end);
      else
        if op ? 'amount' then amt:=(op->>'amount')::numeric;
        elsif op ? 'add' then
          add_value:=(op->>'add')::numeric;
          if op#>'{started,to}'='null'::jsonb and op#>'{started,from}'<>'null'::jsonb then
            add_value:=least(add_value,case when goal->>'unit'='분' then 720 when goal->>'unit'='시간' then 12 else add_value end);
          end if;
          amt:=greatest(0,least(1000000,pg_catalog.round(coalesce(carried,0)+add_value,2)));
        else amt:=carried; end if;
        if op ? 'started' then started:=(op#>>'{started,to}')::timestamptz; end if;
        -- The command decides the ending (끝냄 · 여기까지 · 완료 풀기, a number, or a changed percent on a % task); a timer or note alone leaves it.
        writes_ending:=ending is not null or op ? 'amount' or op ? 'add'
          or (goal is null and not op ? 'started' and (op->>'percent')::integer is distinct from task.percent);
      end if;
      -- Later days move with this day's change, each by what the day before it actually moved; what they held goes into the
      -- effect for the undo.
      day_change:=pg_catalog.round(coalesce(amt,prev_amount,0)-coalesce(carried,0),2);
      total:=coalesce(amt,prev_amount); carry:=day_change;
      for r_day,r_amount,r_pct,r_ver,r_rver in select r.day,r.amount,r.percent,
            case when (r.ext#>>'{version,row}')::bigint=r.seq then (r.ext#>>'{version,s}')::bigint else r.seq end,
            coalesce((r.ext->>'recVer')::bigint,case when (r.ext#>>'{version,row}')::bigint=r.seq then (r.ext#>>'{version,s}')::bigint else r.seq end)
          from flowme_private.tu_day_records_v1 r
          where r.owner_id=actor and r.task_id=tid and r.day>day_key and r.deleted_at is null and r.amount is not null order by r.day loop
        r_next:=case when day_change<>0 then greatest(0,least(1000000,pg_catalog.round(r_amount+carry,2))) else r_amount end;
        carry:=pg_catalog.round(r_next-r_amount,2);
        r_new_pct:=case when goal is not null then greatest(0,least(100,pg_catalog.floor(r_next*100/(goal->>'target')::numeric)))::integer else r_pct end;
        if r_next<>r_amount or r_new_pct is distinct from r_pct then
          later_before:=later_before||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_array(r_day,r_amount,r_pct,r_ver,r_rver));
          update flowme_private.tu_day_records_v1 r set amount=r_next,percent=r_new_pct,seq=n,updated_at=pg_catalog.now(),ext=r.ext-'version'
            where r.owner_id=actor and r.task_id=tid and r.day=r_day;
        end if;
        total:=r_next;
      end loop;
      if v3 and writes_ending then
        if ending='open' then st:='open';
        elsif ending in ('full','partial') then st:='done';
        elsif goal is not null then
          st:=case when total is not null and total>=(goal->>'target')::numeric then 'done'
                   when task.status='done' and (kind='partial' or op ? 'started') then 'done' else 'open' end;
        -- An add without such a goal leaves the ending as it is.
        elsif additive then st:=task.status;
        else st:=case when (op->>'percent')::integer=100 then 'done' else 'open' end; end if;
        if st<>'done' then kind:=null;
        elsif ending='full' or (goal is not null and total is not null and total>=(goal->>'target')::numeric) then kind:='full';
        elsif ending='partial' then kind:='partial';
        else kind:=coalesce(kind,'full'); end if;
        pct:=case when st='done' then 100 when additive and goal is null then task.percent else (op->>'percent')::integer end;
        done_values:=pg_catalog.jsonb_build_object('status',st,'percent',pct,
          'done_on',case when st='done' then coalesce(case when task.status='done' then task.done_on end,day_key) end);
      end if;
      if writes_ending and done_values->>'status'<>'done' then kind:=null; end if;
      -- With a goal, percent is the number over the goal: the task's from the last day's number (100 when done), each day's from
      -- that day's cumulative number (0 with none yet; a percent-only command with no number keeps its own).
      if goal is not null and writes_ending then
        done_values:=done_values||pg_catalog.jsonb_build_object('percent',case when done_values->>'status'='done' then 100
          when total is not null then greatest(0,least(100,pg_catalog.floor(total*100/(goal->>'target')::numeric)))::integer
          else (done_values->>'percent')::integer end);
      end if;
      if goal is not null then
        if coalesce(amt,prev_amount) is not null then pct:=greatest(0,least(100,pg_catalog.floor(coalesce(amt,prev_amount)*100/(goal->>'target')::numeric)))::integer;
        elsif v3 then pct:=0; end if;
      elsif writes_ending and v3 then pct:=(done_values->>'percent')::integer; end if;
    end if;
    if has_rv and not note_stale and incoming_rv is distinct from prev_rv then
      next_rv:=incoming_rv;
      next_note_ver:=pg_catalog.jsonb_build_object('s',n,'d',mark->>'d','t',now_ms);
    end if;
    prev:=prev||pg_catalog.jsonb_build_object('s',n,'mark',task.groups->'done','tver',t_ver)
      ||case when note_only then pg_catalog.jsonb_build_object('noteOnly',true,'noteS',next_note_ver->'s') else '{}'::jsonb end
      ||case when rec.task_id is not null then pg_catalog.jsonb_build_object('at',rec.at_ms,'dev',rec.device_id,'ver',rec_ver,'rver',rec_rver) else '{}'::jsonb end
      ||case when pg_catalog.jsonb_array_length(later_before)>0 then pg_catalog.jsonb_build_object('later',later_before) else '{}'::jsonb end;
  end if;
  revived:=flowme_private.tu_revive_internal_v1(tid,n);
  if not note_only and not undo_note_only then
    perform flowme_private.tu_write_internal_v1(tid,done_values,case when unmark then '{}'::jsonb else pg_catalog.jsonb_build_object('done',done_mark) end,n);
  end if;
  -- An undo puts back the task's record version before its command (tu_record_version_v1 keeps a recVer set this way), and a
  -- task that had no done mark has none again.
  if op ? 'undoOf' and not undo_note_only and (unmark or e ? 'tver') then
    update flowme_private.tu_tasks_v1 t set groups=case when unmark then t.groups-'done' else t.groups end,
      ext=case when e ? 'tver' then t.ext||pg_catalog.jsonb_build_object('recVer',(e->>'tver')::bigint) else t.ext end
      where t.owner_id=actor and t.id=tid;
  end if;
  insert into flowme_private.tu_day_records_v1 as r(owner_id,task_id,day,percent,seq,at_ms,device_id,deleted_at,amount,started_at,done_kind,ext)
    values(actor,tid,day_key,pct,n,w_at,w_dev,case when tombstone then pg_catalog.now() end,amt,started,kind,
      case when w_ver is null then '{}'::jsonb else pg_catalog.jsonb_build_object('version',w_ver) end
        ||pg_catalog.jsonb_build_object('recVer',w_rver)
        ||case when next_rv is not null then pg_catalog.jsonb_build_object('rec_values',next_rv) else '{}'::jsonb end
        ||case when next_note_ver is not null then pg_catalog.jsonb_build_object('noteVer',next_note_ver) else '{}'::jsonb end)
    on conflict (owner_id,task_id,day) do update set percent=excluded.percent,seq=n,at_ms=w_at,device_id=w_dev,
      deleted_at=excluded.deleted_at,updated_at=pg_catalog.now(),amount=excluded.amount,started_at=excluded.started_at,done_kind=excluded.done_kind,
      ext=(r.ext-'version'-'rec_values'-'recValuesMark'-'noteVer')
        ||case when w_ver is null then '{}'::jsonb else pg_catalog.jsonb_build_object('version',w_ver) end
        ||pg_catalog.jsonb_build_object('recVer',w_rver)
        ||case when next_rv is not null then pg_catalog.jsonb_build_object('rec_values',next_rv) else '{}'::jsonb end
        ||case when next_note_ver is not null then pg_catalog.jsonb_build_object('noteVer',next_note_ver) else '{}'::jsonb end;
  return pg_catalog.jsonb_build_object('result',case when revived then 'revived' else 'applied' end,'effect',prev);
end;
$progress$;
revoke all on function flowme_private.tu_progress_stage2(jsonb,jsonb) from public, anon, authenticated, service_role;

create or replace function flowme_private.tu_move_effect_internal_v1(op jsonb, mark jsonb, task flowme_private.tu_tasks_v1,
  target_when jsonb, original_effect jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $move$
declare
  actor uuid := auth.uid();
  new_seq bigint := (mark->>'s')::bigint;
  before_record jsonb;
  day_end date;
  today_value date := (op->>'today')::date;
  target_date date := (target_when->>'do_date')::date;
  previous jsonb := pg_catalog.jsonb_build_object('do_unit', task.do_unit, 'do_date', task.do_date,
    'do_time', task.do_time, 'sort_key', task.sort_key, 'first_date', task.first_date);
  patch jsonb;
  postponed boolean := false;
  count_after int := task.postpone_count;
begin
  if original_effect is not null then
    patch := original_effect->'prev';
    if original_effect->'postponed' = 'true'::jsonb then
      count_after := greatest(0, count_after - 1);
      -- Only the placement belongs to the move. A peer may have since recorded progress for this day.
      before_record:=original_effect->'record_prev';
      update flowme_private.tu_day_records_v1 r set moved_to=(before_record->>'moved_to')::date,
        moved_unit=before_record->>'moved_unit',late_days=(before_record->>'late_days')::integer,
        deleted_at=case when (before_record='null'::jsonb or before_record->>'deleted_at' is not null)
          and r.percent is null and r.memo is null and r.do_time is null and r.done_subtask_ids is null
          -- 20261124140000 (Codex r5b) + 20261127090000: a number, timer, ending, or rec_values is the day's own record too; the row stays.
          and r.amount is null and r.started_at is null and r.done_kind is null
          and (pg_catalog.jsonb_typeof(r.ext->'rec_values') is distinct from 'object' or r.ext->'rec_values'='{}'::jsonb) then pg_catalog.now()
          -- 20261124140000 (Neon audit): a row someone deleted since stays deleted; the undo puts back only the placement.
          else r.deleted_at end,
        updated_at=pg_catalog.now(),seq=new_seq where r.owner_id=actor and r.task_id=task.id and r.day=(patch->>'do_date')::date;
    end if;
    update flowme_private.tu_ops_v1 o set effect = o.effect || pg_catalog.jsonb_build_object('undone_by', op->>'opId')
      where o.owner_id = actor and o.op_id = op->>'undoOf';
  else
    patch := target_when || pg_catalog.jsonb_build_object('sort_key', op->>'sort_key',
      'first_date', coalesce(task.first_date, target_date));
    if task.do_unit <> 'none' and task.do_date <= today_value
       and (task.do_date is distinct from target_date or task.do_unit <> target_when->>'do_unit') then
      postponed := true;
      count_after := count_after + 1;
      day_end := case task.do_unit when 'week' then task.do_date + 6
        when 'month' then (task.do_date + interval '1 month' - interval '1 day')::date
        when 'year' then pg_catalog.make_date(extract(year from task.do_date)::int, 12, 31)
        else task.do_date end;
      select pg_catalog.to_jsonb(r) - 'owner_id' into before_record from flowme_private.tu_day_records_v1 r
        where r.owner_id = actor and r.task_id = task.id and r.day = task.do_date;
      -- 20261124140000 (Neon audit): a move is no record write. The day row keeps its writer, time and record version
      -- (ext.recVer), so a record.put made offline before the move is judged against the last record write; a row the move
      -- makes has record version 0.
      insert into flowme_private.tu_day_records_v1 as r (owner_id,task_id,day,moved_to,moved_unit,late_days,at_ms,device_id,seq,ext)
        values (actor,task.id,task.do_date,target_date,target_when->>'do_unit',
          case when day_end < today_value then today_value - day_end end,(mark->>'t')::bigint,mark->>'d',new_seq,'{"recVer":0}'::jsonb)
        on conflict (owner_id, task_id, day) do update set moved_to = excluded.moved_to, moved_unit = excluded.moved_unit,
          late_days = excluded.late_days,
          seq = excluded.seq, deleted_at = null, updated_at = pg_catalog.now() where r.owner_id = actor;
    end if;
  end if;
  return pg_catalog.jsonb_build_object('patch', patch || pg_catalog.jsonb_build_object('postpone_count', count_after),
    'effect', pg_catalog.jsonb_build_object('prev', previous, 'postponed', postponed, 'record_prev', before_record));
end;
$move$;

create or replace function flowme_private.tu_dispatch_stage3(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $body$
declare
  actor uuid:=auth.uid(); cmd text:=op->>'kind'; rid text:=op->>'id'; n bigint:=(mark->>'s')::bigint; device text:=mark->>'d';
  required text[]:=array['opId','kind','id','at']; k text; key_id text:=rid; target date; now_day date;
  draft jsonb:=op->'row'; patch jsonb:=op->'value'; old jsonb; fresh jsonb; template jsonb; item jsonb; field text; note text;
  stamp jsonb:=jsonb_build_object('seq',n,'updated_at',now()); entity jsonb; repeat_defaults jsonb; progress_goal jsonb; row_data jsonb; fresh_row jsonb; add_value numeric;
  entries jsonb:='[]'; entry jsonb; effect jsonb:='[]'; rec flowme_private.tu_ops_v1%rowtype; curr jsonb; back jsonb;
  checklist jsonb; saved jsonb; previous jsonb; path_key text[]; ids jsonb; folder text; linked jsonb; touched_task boolean:=false; text_marks jsonb; text_field text; prior_mark jsonb; incoming_fields integer;
  apply_rec_values boolean:=false; amount_changed boolean:=false; writes_record boolean:=false; occ_note_only boolean:=false; note_ver jsonb;
begin
  case cmd
    when 'repeat.put','memo.put' then required:=required||array['row'];
    when 'repeat.split' then required:=required||array['row','base','day','newId'];
    when 'repeat.stop' then required:=required||array['base','day'];
    when 'repeat.delete','memo.delete' then required:=required||array['base','deleteBatch'];
    when 'occ.put' then required:=required||array['base','day','value'];
    when 'memo.set','settings.set' then required:=required||array['base','value'];
    when 'stage3.undo' then required:=required||array['undoOf'];
    when 'repeat.restore','memo.restore','trash.purge' then null;
    else raise exception using errcode='TU001',message='shape';
  end case;
  if not flowme_private.tu_keys_internal_v1(op,required,case when cmd='occ.put' then array['add','startedFrom'] else '{}'::text[] end) or not flowme_private.tu_millis_internal_v1(op->'at')
    or not flowme_private.tu_text_internal_v1(op->'id',1,160)
    or (op ? 'base' and not flowme_private.tu_uint_internal_v1(op->'base'))
    or (op ? 'day' and (op->>'day' is null or not flowme_private.tu_date_internal_v1(op->'day')))
    or (op ? 'deleteBatch' and not flowme_private.tu_text_internal_v1(op->'deleteBatch',1,160))
    or (op ? 'undoOf' and not flowme_private.tu_text_internal_v1(op->'undoOf',1,160))
    or (op ? 'value' and (jsonb_typeof(patch)<>'object' or patch='{}'::jsonb and not op ? 'add'))
    or (op ? 'add' and (flowme_private.tu_amount_delta_valid_v1(op->'add') is not true or patch ? 'amount'))
    or (op ? 'startedFrom' and (not patch ? 'started_at' or op->'startedFrom'<>'null'::jsonb and flowme_private.tu_stamp_valid_v1(op->'startedFrom') is not true)) then
    raise exception using errcode='TU001',message='shape'; end if;
  if cmd in ('settings.set','trash.purge') and rid<>'account' then raise exception using errcode='TU001',message='id'; end if;
  if cmd='trash.purge' then return flowme_private.tu_purge_stage3(n); end if;
  if cmd='stage3.undo' then
    select p.* into rec from flowme_private.tu_ops_v1 p where p.owner_id=actor and p.op_id=op->>'undoOf' and p.entity_id=rid and p.device_id=device
      and p.result='applied' and p.effect ? 'stage3' and not(p.effect ? 'undone_by')
      and p.epoch=(select a.epoch from flowme_private.tu_accounts_v1 a where a.owner_id=actor);
    if not found then raise exception using errcode='TU001',message='undo-missing'; end if;
    for entry in select e from jsonb_array_elements(rec.effect->'stage3') e loop
      curr:=flowme_private.tu_read_stage3(entry->>'kind',entry->>'key');previous:=entry->'before';saved:=entry->'after';back:=curr;
      if curr is null then raise exception using errcode='TU001',message='undo-missing';end if;
      if entry->>'kind'='preferences' then
        for path_key in
          select array['settings',property_name.name] from jsonb_object_keys((saved->'settings')||coalesce(previous->'settings','{}')) as property_name(name) where property_name.name<>'notifications'
          union all select array['settings','notifications',property_name.name] from jsonb_object_keys(coalesce(saved#>'{settings,notifications}','{}')||coalesce(previous#>'{settings,notifications}','{}')) as property_name(name)
        loop
          if previous#>path_key is distinct from saved#>path_key then
            if curr#>path_key is distinct from saved#>path_key then return '{"result":"kept-other"}';end if;
            if previous#>path_key is null then back:=back#-path_key;
            else back:=jsonb_set(back,path_key,previous#>path_key,true);end if;
          end if;
        end loop;
        if back#>'{settings,notifications}'='{}'::jsonb and previous#>'{settings,notifications}' is null then back:=back#-'{settings,notifications}';end if;
        entries:=entries||jsonb_build_array(jsonb_build_object('kind','preferences','key','account','row',back));
        continue;
      end if;
      if entry->>'kind'='occurrence' then
        -- 20261124140000 (Codex int-g r4, 총괄 11/25; Neon review of 17819716): an undo runs only while nobody has written the
        -- round since the command — its version (seq, or the version an undo put back: ext.version {s, row} while the seq is
        -- still row) is still the seq the command left — and then puts back every field the command changed, writer included,
        -- and the version the round had, so the command before it can be undone next; a round the command made goes. Otherwise
        -- nothing changes (kept-other). Receipts from before Neon's review keep whole rows and read the same way. Codex r5b (r6):
        -- the round's repeat is part of its record — an edit, split or stop of the repeat since skips the undo too.
        if (case when (curr#>>'{ext,version,row}')::bigint=(curr->>'seq')::bigint then (curr#>>'{ext,version,s}')::bigint else (curr->>'seq')::bigint end) is distinct from (saved->>'seq')::bigint
          or coalesce((flowme_private.tu_read_stage3('repeat',curr->>'repeat_id')->>'seq')::bigint,0)>(saved->>'seq')::bigint then
          return '{"result":"kept-other"}';end if;
        if previous='null'::jsonb then
          -- A round the command made goes with version 0 ("none"), so the command before it can still be undone.
          entries:=entries||jsonb_build_array(jsonb_build_object('kind',entry->>'kind','key',entry->>'key','row',curr||jsonb_build_object('deleted_at',now()),'ver',0));
        else
          entries:=entries||jsonb_build_array(jsonb_build_object('kind',entry->>'kind','key',entry->>'key','row',curr||previous,
            'ver',coalesce(entry->'ver',to_jsonb((case when (previous#>>'{ext,version,row}')::bigint=(previous->>'seq')::bigint then (previous#>>'{ext,version,s}')::bigint else (previous->>'seq')::bigint end)))));
        end if;
        continue;
      end if;
      for field in select jsonb_object_keys(saved-array['seq','created_at','updated_at','groups','device_id','at_ms']) loop
        if previous='null'::jsonb or previous->field is distinct from saved->field then
          if curr->field is distinct from saved->field then return '{"result":"kept-other"}';end if;
          if previous<>'null'::jsonb then back:=jsonb_set(back,array[field],coalesce(previous->field,'null'));end if;
        end if;
      end loop;
      if previous='null'::jsonb then back:=back||jsonb_build_object('deleted_at',now()); end if;
      if back ? 'groups' then back:=back||jsonb_build_object('groups',jsonb_build_object('change',mark));end if;
      entries:=entries||jsonb_build_array(jsonb_build_object('kind',entry->>'kind','key',entry->>'key','row',back));
    end loop;
  else
    k:=case when cmd like 'repeat.%' then 'repeat' when cmd like 'memo.%' then 'dayMemo' when cmd='occ.put' then 'occurrence' else 'preferences' end;
    target:=(op->>'day')::date;
    if k='occurrence' then key_id:=rid||'|'||(op->>'day');end if;
    old:=flowme_private.tu_read_stage3(k,key_id);
    if cmd in ('repeat.put','memo.put') and old is not null then raise exception using errcode='TU001',message='exists';end if;
    if cmd not in ('repeat.put','memo.put','occ.put','settings.set') and old is null then raise exception using errcode='TU001',message='missing';end if;
    if (cmd in ('repeat.restore','memo.restore') and old->>'deleted_at' is null)
       or (cmd in ('repeat.delete','memo.delete') and old->>'deleted_at' is not null) then return '{"result":"noop"}';end if;
    if cmd='memo.set' and old->>'deleted_at' is null and old @> patch then return '{"result":"noop"}';end if;
    if k in ('repeat','dayMemo') and op ? 'base' and (old->>'seq')::bigint>(op->>'base')::bigint and old#>>'{groups,change,d}'<>device then
      raise exception using errcode='TU001',message='exists';end if;
    entity:=jsonb_build_object('created_at',now(),'updated_at',now(),'seq',n,'deleted_at',null,'delete_batch',null,'origin',null,'ext','{}'::jsonb,
      'groups',jsonb_build_object('change',mark));
    repeat_defaults:=entity||jsonb_build_object('memo',null,'folder_id',null,'time',null,'checklist','[]'::jsonb,'notify_off',false,'stopped_on',null,'prev_repeat_id',null,'own_values','{}'::jsonb);
    if cmd in ('repeat.put','repeat.split','memo.put') and
      (case when cmd='repeat.split' then op->>'newId' else rid end) !~ (case when k='repeat' then '^repeat-' else '^memo-' end || '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
      raise exception using errcode='TU001',message='id';end if;
    if cmd in ('repeat.put','repeat.split') and flowme_private.tu_repeat_valid_stage3(draft) is not true then raise exception using errcode='TU001',message='shape';end if;
    folder:=coalesce(draft->>'folder_id',patch->>'folder_id');
    if folder is not null and not exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=folder and f.deleted_at is null) then
      raise exception using errcode='TU001',message='folder-missing';end if;
    case cmd
      when 'repeat.put' then fresh:=repeat_defaults||draft||jsonb_build_object('id',rid);
      when 'repeat.delete','memo.delete' then fresh:=old||jsonb_build_object('deleted_at',now(),'delete_batch',op->>'deleteBatch');
      when 'repeat.restore','memo.restore' then
        fresh:=old||jsonb_build_object('deleted_at',null,'delete_batch',null);
        if old->>'folder_id' is not null and not exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=old->>'folder_id' and f.deleted_at is null) then
          fresh:=fresh||jsonb_build_object('folder_id',null);end if;
      when 'repeat.stop','repeat.split' then
        if old->>'deleted_at' is not null or target<(old->>'start_date')::date then raise exception using errcode='TU001',message='date';end if;
        if cmd='repeat.stop' then
          if (old->>'stopped_on')::date<=target then return '{"result":"noop"}';end if;
          fresh:=old||jsonb_build_object('stopped_on',target);
        else
          if flowme_private.tu_read_stage3(k,op->>'newId') is not null then raise exception using errcode='TU001',message='exists';end if;
          if flowme_private.tu_matches_stage3(old,target) is not true or (draft->>'start_date')::date<target then raise exception using errcode='TU001',message='date';end if;
          fresh:=old||jsonb_build_object('ends',jsonb_build_object('kind','until','date',target-1),'stopped_on',target);
          entries:=jsonb_build_array(jsonb_build_object('kind',k,'key',op->>'newId','row',
            repeat_defaults
            ||case when not (draft ? 'own_values') then jsonb_build_object('own_values',coalesce(old->'own_values','{}'::jsonb)) else '{}'::jsonb end
            ||draft||jsonb_build_object('id',op->>'newId','prev_repeat_id',rid)));
        end if;
      when 'memo.put','memo.set' then
        saved:=case when cmd='memo.put' then draft else patch end;
        if not flowme_private.tu_keys_internal_v1(saved,case when cmd='memo.put' then array['day','body'] else '{}'::text[] end,array['day','body','folder_id','sort_key'])
          or saved ? 'body' and not flowme_private.tu_text_internal_v1(saved->'body',0,20000)
          or saved ? 'day' and saved->>'day' is not null and not flowme_private.tu_date_internal_v1(saved->'day')
          or saved ? 'sort_key' and not flowme_private.tu_text_internal_v1(saved->'sort_key',1,200) then raise exception using errcode='TU001',message='shape';end if;
        fresh:=coalesce(old,entity||jsonb_build_object('id',rid,'folder_id',null,'sort_key','K'))||saved||jsonb_build_object('deleted_at',null,'delete_batch',null);
        if fresh->>'folder_id' is not null and not exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=fresh->>'folder_id' and f.deleted_at is null) then fresh:=fresh||jsonb_build_object('folder_id',null);end if;
      when 'settings.set' then
        if not flowme_private.tu_keys_internal_v1(patch,'{}',array['displayName','notifications'])
          or patch ? 'displayName' and (not flowme_private.tu_text_internal_v1(patch->'displayName',0,100) or patch->>'displayName' ~ '[\r\n]') then
          raise exception using errcode='TU001',message='shape';end if;
        saved:=(old->'settings')||patch;
        if patch ? 'notifications' then
          item:=patch->'notifications';
          if item='{}'::jsonb or not flowme_private.tu_keys_internal_v1(item,'{}',array['morning','timed','evening','quiet','morningTime','eveningTime','quietFrom','quietTo','leadMinutes']) then raise exception using errcode='TU001',message='shape';end if;
          for field in select jsonb_object_keys(item) loop
            if field in ('morning','timed','evening','quiet') and jsonb_typeof(item->field)<>'boolean'
              or field in ('morningTime','eveningTime','quietFrom','quietTo') and coalesce(item->>field,'') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
              or field='leadMinutes' and (not flowme_private.tu_uint_internal_v1(item->field) or (item->>field)::numeric>1440) then raise exception using errcode='TU001',message='shape';end if;
          end loop;
          saved:=jsonb_set(saved,'{notifications}',coalesce(old#>'{settings,notifications}','{}')||item);
        end if;
        if saved=old->'settings' then return '{"result":"noop"}';end if;
        fresh:=old||jsonb_build_object('settings',saved);
      when 'occ.put' then
        template:=flowme_private.tu_read_stage3('repeat',rid);
        if template is null and old is null then raise exception using errcode='TU001',message='missing';end if;
        if (old is null or old->>'deleted_at' is not null) and flowme_private.tu_matches_stage3(template,target) is not true then raise exception using errcode='TU001',message='date';end if;
        if not flowme_private.tu_keys_internal_v1(patch,'{}',array['status','percent','memo','time','title_snapshot','done_on','done_item_ids','detached_task_id','item','amount','started_at','done_kind','own_values','rec_values'])
          or patch ? 'status' and coalesce(patch->>'status','') not in ('open','done','skipped','detached')
          or patch ? 'percent' and (not flowme_private.tu_uint_internal_v1(patch->'percent') or (patch->>'percent')::numeric>100)
          or patch ? 'done_on' and patch->>'done_on' is not null and not flowme_private.tu_date_internal_v1(patch->'done_on')
          or patch ? 'memo' and patch->>'memo' is not null and not flowme_private.tu_text_internal_v1(patch->'memo',0,20000)
          or patch ? 'time' and patch->>'time' is not null and patch->>'time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,6})?)?$'
          or patch ? 'title_snapshot' and (not flowme_private.tu_text_internal_v1(patch->'title_snapshot',1,2000) or patch->>'title_snapshot' ~ '[\r\n]')
          or (patch ? 'item' and patch ? 'done_item_ids')
          or patch ? 'amount' and patch->'amount'<>'null'::jsonb and flowme_private.tu_amount_valid_v1(patch->'amount') is not true
          or patch ? 'started_at' and patch->'started_at'<>'null'::jsonb and flowme_private.tu_stamp_valid_v1(patch->'started_at') is not true
          or patch ? 'done_kind' and patch->>'done_kind' is not null and patch->>'done_kind' not in ('full','partial')
          or patch ? 'own_values' and patch->'own_values'<>'null'::jsonb and flowme_private.tu_own_values_valid_v1(patch->'own_values',false) is not true
          or patch ? 'rec_values' and patch->'rec_values'<>'null'::jsonb and flowme_private.tu_record_values_valid_v1(patch->'rec_values') is not true then raise exception using errcode='TU001',message='shape';end if;
        -- 20261124140000: a timer moves only while the stored start is still startedFrom (two devices stopping it count once).
        if op ? 'startedFrom' and (case when old->>'deleted_at' is null then (old->>'started_at')::timestamptz end) is distinct from (op->>'startedFrom')::timestamptz then
          return '{"result":"kept-other"}';end if;
        -- r8 (Codex r6d P1-5): a start sent without startedFrom (older screens) lands only while no timer runs — never over another's.
        if not op ? 'startedFrom' and patch ? 'started_at' and patch->'started_at'<>'null'::jsonb
          and (case when old->>'deleted_at' is null then old->>'started_at' end) is not null then return '{"result":"kept-other"}';end if;
        checklist:=coalesce(template->'checklist','[]');
        -- Current clients send their device-local completion day. Seoul is the fallback for older commands.
        now_day:=(to_timestamp((mark->>'t')::double precision/1000) at time zone 'Asia/Seoul')::date;
        fresh:=jsonb_build_object('repeat_id',rid,'day',target,'created_at',now(),'status','open','percent',0,'time',template->'time',
          'title_snapshot',template->'title','done_item_ids','[]'::jsonb,'detached_task_id',null,'memo',template->'memo','ext','{}'::jsonb);
        if old->>'deleted_at' is null then fresh:=fresh||coalesce(old,'{}');end if;
        if old is not null and old->>'deleted_at' is null then
          if jsonb_typeof(old#>'{ext,textMarks}')='object' then text_marks:=old#>'{ext,textMarks}';
          else
            prior_mark:=jsonb_build_object('s',old->'seq','d',old->'device_id');
            text_marks:=jsonb_build_object('title_snapshot',prior_mark,'memo',prior_mark)
              ||case when old->'ext' ? 'own_values' then jsonb_build_object('own_values',prior_mark) else '{}'::jsonb end;
          end if;
          if jsonb_typeof(old#>'{ext,noteVer}')='object' then note_ver:=old#>'{ext,noteVer}';
          elsif jsonb_typeof(old#>'{ext,textMarks,rec_values}')='object' then
            note_ver:=jsonb_build_object('s',old#>'{ext,textMarks,rec_values,s}','d',old#>'{ext,textMarks,rec_values,d}','t',(old->>'at_ms')::bigint);
          elsif jsonb_typeof(old#>'{ext,rec_values}')='object' and old#>'{ext,rec_values}'<>'{}'::jsonb then
            note_ver:=jsonb_build_object('s',case when (old#>>'{ext,version,row}')::bigint=(old->>'seq')::bigint then (old#>>'{ext,version,s}')::bigint else (old->>'seq')::bigint end,'d',old->>'device_id','t',(old->>'at_ms')::bigint);
          else note_ver:=null;
          end if;
        else text_marks:='{}'::jsonb; note_ver:=null; end if;
        incoming_fields:=0;
        foreach text_field in array array['title_snapshot','memo'] loop
          if patch ? text_field then
            incoming_fields:=incoming_fields+1;
            if fresh->text_field is distinct from patch->text_field then
              prior_mark:=text_marks->text_field;
              if (prior_mark->>'s')::bigint>(op->>'base')::bigint and prior_mark->>'d'<>device then
                raise exception using errcode='TU001',message='exists';end if;
              text_marks:=jsonb_set(text_marks,array[text_field],jsonb_build_object('s',mark->'s','d',device),true);
            end if;
          end if;
        end loop;
        if patch ? 'own_values' then
          incoming_fields:=incoming_fields+1;
          if coalesce(fresh#>'{ext,own_values}','{}'::jsonb) is distinct from coalesce(nullif(patch->'own_values','null'::jsonb),'{}'::jsonb) then
            prior_mark:=text_marks->'own_values';
            if (prior_mark->>'s')::bigint>(op->>'base')::bigint and prior_mark->>'d'<>device then
              raise exception using errcode='TU001',message='exists';end if;
            text_marks:=jsonb_set(text_marks,array['own_values'],jsonb_build_object('s',mark->'s','d',device),true);
          end if;
        end if;
        apply_rec_values:=false;
        if patch ? 'rec_values' then
          incoming_fields:=incoming_fields+1;
          if coalesce(fresh#>'{ext,rec_values}','{}'::jsonb) is distinct from coalesce(nullif(patch->'rec_values','null'::jsonb),'{}'::jsonb) then
            if coalesce((note_ver->>'s')::bigint>(op->>'base')::bigint and note_ver->>'d'<>device,false) then
              if not (op ? 'add') then raise exception using errcode='TU001',message='exists'; end if;
            else
              note_ver:=jsonb_build_object('s',mark->'s','d',device,'t',(mark->>'t')::bigint);
              apply_rec_values:=true;
            end if;
          end if;
        end if;
        -- 20261124140000 (Neon review of 17819716): the round's version (after an undo, the one it put back) against base;
        -- r9 (Neon r6e P2-2): its record version when it has one, so a memo or another non-record write does not make a number stale.
        if old->>'deleted_at' is null and old->>'device_id'<>device and coalesce((old#>>'{ext,recVer}')::bigint,case when (old#>>'{ext,version,row}')::bigint=(old->>'seq')::bigint then (old#>>'{ext,version,s}')::bigint else (old->>'seq')::bigint end)>(op->>'base')::bigint
          and (old->>'at_ms')::bigint>(mark->>'t')::bigint and not(patch ? 'item') then
          -- 20261124140000 (Codex int-g r2): every field of a command applies; with a newer change elsewhere an add still lands
          -- and that change keeps its ending.
          if op ? 'add' then patch:=patch-array['status','percent','done_on','done_kind'];
          elsif incoming_fields=0 then return '{"result":"kept-other"}';
          elsif exists(select 1 from jsonb_object_keys(patch) as property_name(name)
            where property_name.name not in ('memo','title_snapshot','own_values','rec_values')) then raise exception using errcode='TU001',message='exists'; end if;
        end if;
        amount_changed:=patch ? 'amount' and not (patch ? 'rec_values' and old is not null and old->>'deleted_at' is null
          and (patch->>'amount')::numeric is not distinct from (old->>'amount')::numeric
          and not patch ? 'status' and not patch ? 'done_kind');
        writes_record:=(op ? 'add') or amount_changed
          or (patch ?| array['status','percent','done_on','done_kind','started_at','item','done_item_ids','detached_task_id']);
        occ_note_only:=(patch ? 'rec_values') and not writes_record;
        fresh:=fresh||jsonb_build_object('ext',(coalesce(fresh->'ext','{}'::jsonb)-'noteVer')
          ||jsonb_build_object('textMarks',text_marks-'rec_values')
          ||case when note_ver is not null then jsonb_build_object('noteVer',note_ver) else '{}'::jsonb end);
        if patch ? 'own_values' then
          if patch->'own_values'='null'::jsonb or patch->'own_values'='{}'::jsonb then
            fresh:=jsonb_set(fresh,'{ext}',coalesce(fresh->'ext','{}'::jsonb)-'own_values');
          else
            fresh:=jsonb_set(fresh,'{ext}',coalesce(fresh->'ext','{}'::jsonb)||jsonb_build_object('own_values',patch->'own_values'));
          end if;
        end if;
        if apply_rec_values then
          if patch->'rec_values'='null'::jsonb or patch->'rec_values'='{}'::jsonb then
            fresh:=jsonb_set(fresh,'{ext}',coalesce(fresh->'ext','{}'::jsonb)-'rec_values');
          else
            fresh:=jsonb_set(fresh,'{ext}',coalesce(fresh->'ext','{}'::jsonb)||jsonb_build_object('rec_values',patch->'rec_values'));
          end if;
        end if;
        fresh:=fresh||(patch-array['item','own_values','rec_values'])
          ||jsonb_build_object(
            'at_ms',case when occ_note_only and old is not null and old->>'deleted_at' is null then (old->>'at_ms')::bigint else (mark->>'t')::bigint end,
            'device_id',case when occ_note_only and old is not null and old->>'deleted_at' is null then old->>'device_id' else device end,
            'deleted_at',null
          );
        -- 20261124140000: an add lands on what the occurrence holds now; with a goal (not %) it ends at the goal and opens below
        -- it; 여기까지 (partial) stays (lib/flow/task-unit/model/stage3-decision.ts).
        -- A stopped timer adds at most 12 hours (720분, 12시간).
        if op ? 'add' then
          add_value:=(op->>'add')::numeric;
          if op->'startedFrom'<>'null'::jsonb and patch->'started_at'='null'::jsonb then
            add_value:=least(add_value,case when template#>>'{goal,unit}'='분' then 720 when template#>>'{goal,unit}'='시간' then 12 else add_value end);end if;
          fresh:=fresh||jsonb_build_object('amount',greatest(0,least(1000000,round(coalesce((fresh->>'amount')::numeric,0)+add_value,2))));
        end if;
        progress_goal:=case when jsonb_typeof(template->'goal')='object' and template#>>'{goal,unit}'<>'%' then template->'goal' end;
        -- Codex r5b (r6) + 20261127090000: a timer or note alone never changes how a round ended; a number or an ending does.
        if (op ? 'add' or amount_changed or patch ? 'done_kind') and progress_goal is not null and not patch ? 'status' and fresh->>'amount' is not null then
          if (fresh->>'amount')::numeric>=(progress_goal->>'target')::numeric then fresh:=fresh||'{"status":"done","done_kind":"full"}'::jsonb;
          -- A timer start or stop never reopens it (Neon audit P1-5); a number reaching the goal still ends it.
          elsif old->>'deleted_at' is null and old->>'status'='done' and (old->>'done_kind'='partial' or patch ? 'started_at') then fresh:=fresh||'{"status":"done"}'::jsonb;
          elsif fresh->>'status'='done' then fresh:=fresh||'{"status":"open"}'::jsonb;
          end if;
        end if;
        if old->>'deleted_at' is null and old->>'status'='detached' and patch->>'detached_task_id' is not null
          and old->>'detached_task_id' is distinct from patch->>'detached_task_id' then raise exception using errcode='TU001',message='exists';end if;
        if patch ? 'done_item_ids' then
          ids:=patch->'done_item_ids';
          if jsonb_typeof(ids)<>'array' or jsonb_array_length(ids)>500 or (select count(distinct x) from jsonb_array_elements(ids)x)<>jsonb_array_length(ids)
            or exists(select 1 from jsonb_array_elements(ids)x where not flowme_private.tu_text_internal_v1(x,1,160)
              or template is not null and not exists(select 1 from jsonb_array_elements(checklist)c where c->'id'=x)) then raise exception using errcode='TU001',message='shape';end if;
        end if;
        if patch ? 'item' then
          item:=patch->'item';
          if not flowme_private.tu_keys_internal_v1(item,array['id','done']) or jsonb_typeof(item->'done')<>'boolean'
            or not exists(select 1 from jsonb_array_elements(checklist)c where c->'id'=item->'id') then raise exception using errcode='TU001',message='shape';end if;
          ids:=fresh->'done_item_ids';
          if item->'done'='true'::jsonb then
            if not ids @> jsonb_build_array(item->'id') then ids:=ids||jsonb_build_array(item->'id');end if;
          else ids:=ids-(item->>'id');end if;
          fresh:=fresh||jsonb_build_object('done_item_ids',ids,'percent',round(100.0*jsonb_array_length(ids)/jsonb_array_length(checklist)),
            'status',case when jsonb_array_length(ids)=jsonb_array_length(checklist) then 'done' else 'open' end);
        end if;
        if fresh->>'status'='done' then fresh:=fresh||jsonb_build_object('percent',100,'done_on',coalesce(patch->>'done_on',old->>'done_on',now_day::text));
        else fresh:=fresh||jsonb_build_object('done_on',null);
          if patch->>'status'='open' and not(patch ? 'percent') and old->>'status'='done' and not(patch ? 'item') then fresh:=fresh||'{"percent":0}'::jsonb;end if;
        end if;
        if op ? 'add' or amount_changed or patch ?| array['done_kind','status','item','done_item_ids'] then
          if fresh->>'status'<>'done' then fresh:=fresh||'{"done_kind":null}'::jsonb;
          elsif progress_goal is not null and fresh->>'amount' is not null and (fresh->>'amount')::numeric>=(progress_goal->>'target')::numeric or fresh->>'done_kind' is null then
            fresh:=fresh||'{"done_kind":"full"}'::jsonb;
          end if;
        end if;
        -- An open goal round's percent is its number over the goal, whatever the command sent (a percent sent with a timer by an
        -- older screen does not stick; Codex r5b).
        if fresh->>'status'='open' and progress_goal is not null and fresh->>'amount' is not null and not patch ?| array['item','done_item_ids'] then
          fresh:=fresh||jsonb_build_object('percent',greatest(0,least(100,floor((fresh->>'amount')::numeric*100/(progress_goal->>'target')::numeric)))::integer);
        end if;
        if (fresh->>'status'='detached')<>(fresh->>'detached_task_id' is not null) then raise exception using errcode='TU001',message='shape';end if;
        if fresh->>'detached_task_id' is not null then
          linked:=jsonb_build_object('repeat_id',rid,'day',target);
          update flowme_private.tu_tasks_v1 t set repeat_from=linked,updated_at=now(),seq=n where t.owner_id=actor and t.id=fresh->>'detached_task_id' and t.deleted_at is null and (t.repeat_from is null or t.repeat_from=linked);
          if not found then raise exception using errcode='TU001',message='missing';end if;touched_task:=true;n:=n+1;
        end if;
    end case;
    if fresh ? 'groups' then fresh:=fresh||jsonb_build_object('groups',jsonb_build_object('change',mark));end if;
    entries:=jsonb_build_array(jsonb_build_object('kind',k,'key',key_id,'row',fresh))||entries;
  end if;
  for entry in select e from jsonb_array_elements(entries)e loop
    old:=flowme_private.tu_read_stage3(entry->>'kind',entry->>'key');
    -- 20261124140000 (Neon review of 17819716): a round an undo writes keeps the version it had before the undone command
    -- (ext.version {s, row}); any other write of a round drops the mark. A round's receipt keeps only the before values of the
    -- fields that changed, the version before (ver) and the seq after — never the whole row (a memo can be 20,000 characters).
    row_data:=(entry->'row')||stamp||jsonb_build_object('seq',n);
    if entry->>'kind'='occurrence' then
      row_data:=jsonb_set(row_data,'{ext}',(coalesce(row_data->'ext','{}'::jsonb)-'version')
        ||case when entry ? 'ver' then jsonb_build_object('version',jsonb_build_object('s',entry->'ver','row',n)) else '{}'::jsonb end);
      -- r10 (Neon r6f P2-1): a round this write makes starts at record version 0 unless it holds a record, then its seq (an
      -- insert trigger would change the rows the operator restore puts back).
      if (old is null or old->>'deleted_at' is not null) and not coalesce((row_data->'ext') ? 'recVer',false) then
        row_data:=jsonb_set(row_data,'{ext,recVer}',to_jsonb(case when coalesce(row_data->>'status','open')<>'open'
          or coalesce((row_data->>'percent')::numeric,0)<>0 or row_data->>'amount' is not null or row_data->>'started_at' is not null
          or row_data->>'done_kind' is not null or row_data->>'done_on' is not null
          or jsonb_array_length(coalesce(row_data->'done_item_ids','[]'::jsonb))>0 then n else 0 end));
      end if;
    end if;
    perform flowme_private.tu_write_stage3(entry->>'kind',row_data);
    fresh_row:=flowme_private.tu_read_stage3(entry->>'kind',entry->>'key');
    effect:=effect||jsonb_build_array(case
      when entry->>'kind'<>'occurrence' then jsonb_build_object('kind',entry->>'kind','key',entry->>'key','before',old,'after',fresh_row)
      when old is null then jsonb_build_object('kind','occurrence','key',entry->>'key','before',null,'after',jsonb_build_object('seq',fresh_row->'seq'))
      else jsonb_build_object('kind','occurrence','key',entry->>'key',
        'before',(select coalesce(jsonb_object_agg(k.name,old->k.name),'{}'::jsonb) from jsonb_object_keys(old) k(name)
          where k.name<>all(array['seq','updated_at','created_at']) and (old->k.name) is distinct from (fresh_row->k.name)),
        'ver',(case when (old#>>'{ext,version,row}')::bigint=(old->>'seq')::bigint then (old#>>'{ext,version,s}')::bigint else (old->>'seq')::bigint end),'after',jsonb_build_object('seq',fresh_row->'seq')) end);
    n:=n+1;
  end loop;
  if cmd='stage3.undo' then
    update flowme_private.tu_ops_v1 p set effect=p.effect||jsonb_build_object('undone_by',op->>'opId') where p.owner_id=actor and p.op_id=op->>'undoOf';
    return jsonb_build_object('result','applied','high',n-1);
  end if;
  -- 20261124140000 (Neon review of 17819716): 'v3' names a receipt written by this function; the rolled-back one refuses its undo.
  return jsonb_build_object('result','applied','high',n-1,'effect',jsonb_build_object('stage3',effect,'v3',true));
exception when data_exception or check_violation or not_null_violation then raise exception using errcode='TU001',message='shape';
end;
$body$;

commit;
