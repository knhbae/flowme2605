-- Dry run of 20261124140000_flowme_tu_progress_v1 against the real database: applies it inside one transaction, checks that the public
-- projection of every existing Flow and every existing record, occurrence and repeat as sent to the app are unchanged (counts
-- only, no text returned), then always undoes everything. Expected end: ERROR:  DRYRUN_OK …. Run with psql -v ON_ERROR_STOP=1 -f.
begin;
set local lock_timeout='2s';
set local statement_timeout='60s';

create temporary table dryrun_before_v1 on commit drop as select h.id flow_id,flowme_private.tu_flow_project_v1(h.id,null) projected from flowme_private.tu_flows_v1 h;
create temporary table dryrun_rows_v1 on commit drop as select 'r' t,to_jsonb(r) j from flowme_private.tu_day_records_v1 r
  union all select 'o',to_jsonb(o) from flowme_private.tu_occurrences_v1 o union all select 'p',to_jsonb(p) from flowme_private.tu_repeats_v1 p;

-- Stop unless every function to be replaced still has the deployed body this change was built from (or this change's
-- own, or what its rollback leaves), so a body changed elsewhere since is never overwritten. \r is ignored.
do $base$
declare bad text;
begin
 select string_agg(e.f,', ' order by e.f) into bad from (values
  ('tu_operation_before_flow_v1',array['352461ee41da31b24e9efa37d95c603f','103ccd4a213f69227998836e89c77642','6f2fae01456b8e4040cf34d3e067c628']),
  ('tu_progress_stage2',array['50fd01e132202e540295db9177391c84','a5f63afc6568809c47700fb0353f6918','ead574f1ba86d2923996d5dcc048a8bf']),
  ('tu_move_effect_internal_v1',array['208b4f773c96a7c22f9d62ee129cf6fc','285c46ba42cb0c994e3017beaa6d1311']),
  ('tu_value_internal_v1',array['820de9b30fe120d349663a63629dc32a','982f974ea195e1c25e50c1b8a69f5b44']),
  ('tu_dispatch_stage3',array['d0fe79034f29189a0e99c971e18333ff','a5966c29e14565907e7426accc08bad8','84cc2f9dfe290bda05dd1f88ef12b73e']),
  ('tu_repeat_valid_stage3',array['39852e01ba7824a9d24a28b43427f956','5d463276ef67768c51de5f43564d0bd8']),
  ('tu_write_stage3',array['65012035b64b5eb5ccc940ed4ba1c1f1','4d0b20b51a33b6ef37cab80fd62402bf']),
  ('tu_backup_document_v1',array['9649a1d573b598a1242360368fe1bc43','39003259cba544674366f5e08a8c9cdc','3cfdef31d9cffcc265969ae03cea1fb9']),
  ('tu_flow_publish_v1',array['8dc9116739fc7742e3091c2a642851e1','39a7de22c157a08df4b7d6f80236127a']),
  ('tu_flow_project_v1',array['55d6f64fcd54f80f836c3425c53bd7f9','d6c7473e7f3094cf8a7912c119a5dc1c']),
  ('tu_page_internal_v1',array['1f63dd4f9e7757a27b2e72758e21ff43','5ebcfc7e60108255a9c581061471f065','c3b62d6fb219a49926252810e795e5de']),
  ('tu_migration_rows_v1',array['2036fbfa4e0dd3acc39076614f61ab9a','fb1b697b3fed65e9bc11282152383752','dad11fc3ac912f3e90269dae4d30ba22']),
  ('tu_flow_read_v1',array['c01b1c9132dc034708daff68ff24a405','3e5758a6a3223ecae34071675f2c25aa','a59b97e84d22a5aaf688e5a9fe6ef3f4'])
 ) e(f,ok) where not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='flowme_private' and p.proname=e.f and md5(replace(p.prosrc,E'\r',''))=any(e.ok));
 if bad is not null then raise exception 'BASE_CHANGED: %',bad; end if;
end;$base$;

-- r8 (Codex r6d): the undo floor. A re-apply after the rollback (the new columns are there, this migration's floor function
-- is not: the rollback drops it) voids every undo receipt issued before now; a repeated apply keeps its floor; the first apply
-- sets none (receipts from before this migration still undo).
do $floor$
declare f timestamptz:='-infinity';
begin
  if exists(select 1 from pg_catalog.pg_attribute where attrelid='flowme_private.tu_day_records_v1'::pg_catalog.regclass and attname='amount' and not attisdropped) then
    if pg_catalog.to_regprocedure('flowme_private.tu_undo_floor_v1()') is not null then f:=flowme_private.tu_undo_floor_v1();
    else f:=pg_catalog.now(); end if;
  end if;
  perform pg_catalog.set_config('flowme.undo_floor',f::text,true);
end;
$floor$;

-- New columns, nullable, no defaults: existing rows are not rewritten.
alter table flowme_private.tu_day_records_v1
  add column if not exists amount numeric null check (amount is null or (amount >= 0 and amount <= 1000000 and amount = round(amount, 2))),
  add column if not exists started_at timestamptz null,
  add column if not exists done_kind text null check (done_kind is null or done_kind in ('full','partial'));
alter table flowme_private.tu_occurrences_v1
  add column if not exists amount numeric null check (amount is null or (amount >= 0 and amount <= 1000000 and amount = round(amount, 2))),
  add column if not exists started_at timestamptz null,
  add column if not exists done_kind text null check (done_kind is null or done_kind in ('full','partial'));
alter table flowme_private.tu_repeats_v1
  add column if not exists goal jsonb null check (goal is null or jsonb_typeof(goal) = 'object');

-- 기록 종류 v3 checks: the same rules as lib/flow/task-unit/model/goal.ts (isGoal, isAmount, isAmountDelta).
create or replace function flowme_private.tu_goal_valid_v1(g jsonb)
returns boolean language plpgsql immutable security invoker set search_path = ''
as $goal$
declare t numeric; u text;
begin
  if pg_catalog.jsonb_typeof(g) <> 'object' or not flowme_private.tu_keys_internal_v1(g, array['target','unit'])
     or pg_catalog.jsonb_typeof(g->'target') <> 'number' or pg_catalog.jsonb_typeof(g->'unit') <> 'string' then return false; end if;
  t := (g->>'target')::numeric; u := g->>'unit';
  if t <= 0 or t > 1000000 or t <> pg_catalog.round(t, 2) then return false; end if;
  if pg_catalog.char_length(u) < 1 or pg_catalog.char_length(u) > 10 or u <> pg_catalog.btrim(u) or u ~ '[[:cntrl:]]' then return false; end if;
  return u <> '%' or t = 100;
end;
$goal$;
revoke all on function flowme_private.tu_goal_valid_v1(jsonb) from public, anon, authenticated, service_role;
create or replace function flowme_private.tu_amount_valid_v1(a jsonb)
returns boolean language sql immutable security invoker set search_path = ''
as $amount$
  select pg_catalog.jsonb_typeof(a) = 'number' and (a#>>'{}')::numeric between 0 and 1000000
    and (a#>>'{}')::numeric = pg_catalog.round((a#>>'{}')::numeric, 2);
$amount$;
revoke all on function flowme_private.tu_amount_valid_v1(jsonb) from public, anon, authenticated, service_role;
create or replace function flowme_private.tu_amount_delta_valid_v1(a jsonb)
returns boolean language sql immutable security invoker set search_path = ''
as $delta$
  select pg_catalog.jsonb_typeof(a) = 'number' and (a#>>'{}')::numeric <> 0 and pg_catalog.abs((a#>>'{}')::numeric) <= 1000000
    and (a#>>'{}')::numeric = pg_catalog.round((a#>>'{}')::numeric, 2);
$delta$;
revoke all on function flowme_private.tu_amount_delta_valid_v1(jsonb) from public, anon, authenticated, service_role;
create or replace function flowme_private.tu_stamp_valid_v1(x jsonb)
returns boolean language plpgsql stable security invoker set search_path = ''
as $stamp$
begin
  if pg_catalog.jsonb_typeof(x) <> 'string' or (x#>>'{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' then return false; end if;
  perform (x#>>'{}')::timestamptz;
  return true;
exception when others then return false;
end;
$stamp$;
revoke all on function flowme_private.tu_stamp_valid_v1(jsonb) from public, anon, authenticated, service_role;
-- Older app code checks row keys exactly (lib/flow/task-unit/model/wire.ts before 20261124140000): a row without the new
-- values is sent without the new keys, the shape it had before. Used by every function that sends these rows.
create or replace function flowme_private.tu_quiet_progress_v1(a numeric, s timestamptz, k text)
returns text[] language sql immutable security invoker set search_path = ''
as $quiet$ select case when a is null and s is null and k is null then array['amount','started_at','done_kind'] else '{}'::text[] end; $quiet$;
revoke all on function flowme_private.tu_quiet_progress_v1(numeric,timestamptz,text) from public, anon, authenticated, service_role;
create or replace function flowme_private.tu_quiet_goal_v1(g jsonb)
returns text[] language sql immutable security invoker set search_path = ''
as $quiet$ select case when g is null then array['goal'] else '{}'::text[] end; $quiet$;
revoke all on function flowme_private.tu_quiet_goal_v1(jsonb) from public, anon, authenticated, service_role;
-- 기록 종류 v3 r6 (Codex r5b · 총괄 11/25): a task's record version, ext.recVer (lib/flow/task-unit/model/version.ts and
-- server/memory-backend.ts). Every write of a task row passes this trigger: one that changes the task's record state — its
-- ending and done mark, its deletion, its placement, its folder or its goal — sets recVer to the row's seq; any other write (a
-- title, a memo, an order, a place) leaves ext as it is; a write that sets recVer itself (an undo putting back the version
-- before its command) keeps it. Without recVer (a task untouched since before this migration) the done mark's s is the
-- version. Day rows and rounds need none: every write of them is a record write and their seq is their version.
create or replace function flowme_private.tu_record_version_v1()
returns trigger language plpgsql volatile security invoker set search_path = ''
as $version$
begin
  if NEW.ext->'recVer' is distinct from OLD.ext->'recVer' then return NEW; end if;
  if (NEW.status,NEW.percent,NEW.done_on,NEW.deleted_at,NEW.do_unit,NEW.do_date,NEW.do_time,NEW.folder_id,NEW.own_values->'goal',NEW.groups->'done')
     is distinct from (OLD.status,OLD.percent,OLD.done_on,OLD.deleted_at,OLD.do_unit,OLD.do_date,OLD.do_time,OLD.folder_id,OLD.own_values->'goal',OLD.groups->'done')
  then NEW.ext:=coalesce(NEW.ext,'{}'::jsonb)||pg_catalog.jsonb_build_object('recVer',NEW.seq);
  end if;
  return NEW;
end;
$version$;
revoke all on function flowme_private.tu_record_version_v1() from public, anon, authenticated, service_role;
create or replace trigger tu_record_version_v1 before update on flowme_private.tu_tasks_v1
  for each row execute function flowme_private.tu_record_version_v1();
-- 기록 종류 v3 r8 (Codex r6d P1-4, 총괄 11/25): a day row's record version, ext.recVer (model/version.ts withDayRecordVersion).
-- Every update of a day row passes this trigger: a write of its record fields (percent, amount, timer, ending) sets recVer to
-- the row's seq; any other write (a move, its undo) carries it — a row without one (made before this migration) gets its seq,
-- the version it had; a write that sets recVer itself (record.put, its undo) keeps it. An insert keeps what it is given (the
-- operator restore puts rows back as they were); a row without recVer reads its seq.
create or replace function flowme_private.tu_day_record_version_v1()
returns trigger language plpgsql volatile security invoker set search_path = ''
as $version$
begin
  if coalesce(NEW.ext ? 'recVer',false) and NEW.ext->'recVer' is distinct from OLD.ext->'recVer' then return NEW; end if;
  NEW.ext:=coalesce(NEW.ext,'{}'::jsonb)||pg_catalog.jsonb_build_object('recVer',
    case when (NEW.percent,NEW.amount,NEW.started_at,NEW.done_kind) is distinct from (OLD.percent,OLD.amount,OLD.started_at,OLD.done_kind)
      then NEW.seq else coalesce((OLD.ext->>'recVer')::bigint,OLD.seq) end);
  return NEW;
end;
$version$;
revoke all on function flowme_private.tu_day_record_version_v1() from public, anon, authenticated, service_role;
create or replace trigger tu_day_record_version_v1 before update on flowme_private.tu_day_records_v1
  for each row execute function flowme_private.tu_day_record_version_v1();
-- 기록 종류 v3 r9 (Neon r6e P2-2, 총괄 11/25): a round's record version, ext.recVer (model/version.ts
-- withOccurrenceRecordVersion), the day rows' rule: a write of its record fields (status, percent, ending, number, timer,
-- checked items, deletion) sets it to the round's seq; any other write (a memo) carries it — a round without one gets its seq,
-- the version it had; a write that sets recVer itself keeps it. An insert keeps what it is given (the operator restore).
create or replace function flowme_private.tu_occ_record_version_v1()
returns trigger language plpgsql volatile security invoker set search_path = ''
as $version$
begin
  if coalesce(NEW.ext ? 'recVer',false) and NEW.ext->'recVer' is distinct from OLD.ext->'recVer' then return NEW; end if;
  NEW.ext:=coalesce(NEW.ext,'{}'::jsonb)||pg_catalog.jsonb_build_object('recVer',
    case when (NEW.status,NEW.percent,NEW.done_on,NEW.done_kind,NEW.amount,NEW.started_at,NEW.done_item_ids,NEW.deleted_at)
      is distinct from (OLD.status,OLD.percent,OLD.done_on,OLD.done_kind,OLD.amount,OLD.started_at,OLD.done_item_ids,OLD.deleted_at)
      then NEW.seq else coalesce((OLD.ext->>'recVer')::bigint,OLD.seq) end);
  return NEW;
end;
$version$;
revoke all on function flowme_private.tu_occ_record_version_v1() from public, anon, authenticated, service_role;
create or replace trigger tu_occ_record_version_v1 before update on flowme_private.tu_occurrences_v1
  for each row execute function flowme_private.tu_occ_record_version_v1();
-- 기록 종류 v3 r8 (Codex r6d P1-1·2, 총괄 11/25): the time before which undo receipts are void. The re-apply after a rollback sets
-- it to the re-apply's time (a comment on this function, written by the migration), so an undo of anything done before it — while
-- rolled back the record versions were not kept — changes nothing (kept-other). The first apply sets none: receipts from before
-- this migration still undo. Read by tu_operation_before_flow_v1, which every undo passes.
create or replace function flowme_private.tu_undo_floor_v1()
returns timestamptz language sql stable security invoker set search_path = ''
as $floor$ select coalesce(pg_catalog.obj_description('flowme_private.tu_undo_floor_v1()'::pg_catalog.regprocedure,'pg_proc')::timestamptz,'-infinity'::timestamptz) $floor$;
revoke all on function flowme_private.tu_undo_floor_v1() from public, anon, authenticated, service_role;

do $floor$
begin
  execute pg_catalog.format('comment on function flowme_private.tu_undo_floor_v1() is %L',pg_catalog.current_setting('flowme.undo_floor'));
end;
$floor$;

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
    when 'record.put' then required:=required||array['base','day','percent']; optional:=array['undoOf','amount','add','started','end'];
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
-- 20261124140000 (기록 종류 v3, lib/flow/task-unit/model/progress.ts decideProgress): record.put also takes amount (set,
-- kept against base), add (+, on what the task holds when it lands; not kept against base), started {from,to} (a timer,
-- only while the stored start is still `from`) and end (full | partial | open). A goal task (own_values.goal, unit not %)
-- ends at its goal and opens again below it; 여기까지 (partial) stays. Ops without these keys (older devices) behave as
-- before. A timer stop adds at most 12 hours. Every field of a command applies (an add and its end both); with a newer change
-- elsewhere the add still lands and that change keeps its ending.
-- A one-off task's records are cumulative: a change to one day's number moves each later day by what the day before it
-- actually moved (after the 0 … 1,000,000 bounds), and the ending reads the last day's number. With a goal, percent is the
-- number over the goal: each day's from that day's cumulative number, the task's from the last day's (100 when done).
-- Every record.put writes the done group with its mark (a timer alone with the values as they are): that mark is the task's
-- record version.
-- Codex int-g r4 · 총괄 11/25: an undo runs only while nobody has changed the task's record state since its command — the
-- done mark is still the command's own (effect.s; for effects from before this migration the receipt's seq) — and then puts
-- that state back exactly as the command found it: the done group and its mark, the day record, every later day the command
-- moved (effect.later), so the command before it can be undone next. Otherwise it changes nothing and answers kept-other.
-- Neon review of 17819716: the state goes back with its metadata — a task that had no done mark has none again; the day record
-- and each later day get back their writer (at_ms, device_id) and their version: the undo writes a new seq (devices sync by
-- seq) and keeps the earlier version in ext.version {s, row}, which counts while the row's seq is still `row`. The stale check
-- reads that version and skips deleted records. The effect keeps record fields only; later days as [day, amount, percent,
-- version], only the days the command moved.
-- Codex r5b · 총괄 11/25 (r6): "nobody changed the record state" reads versions kept in one place: a day row's version is its
-- seq (every write of it is a record write), or right after an undo the version it put back (ext.version); a task's is
-- ext.recVer, set by the trigger tu_record_version_v1 on every write of its record state (ending, done mark, deletion,
-- placement, folder, goal) and left alone by other writes (the done mark's s for a task untouched since before this). The undo runs only while the task's version is still the command's (a delete, restore, move,
-- folder move, check or goal change since moves it) and no day row of the task has a newer version (a move,
-- its undo, a timer, a memo on the day). It puts back the task row's version (effect.tver); a day row the command made goes
-- with version 0.
-- r7 (Neon audit of every record writer): a day row's record version is ext.recVer, written only by record writes (this
-- function); a move keeps it, and keeps the row's writer and time. The stale check reads it, so a record.put made offline
-- before a move is not turned away by the move. A timer start or stop never reopens a done task.
-- r8 (Codex r6d P1-3): a record.put that revives the task (or its deleted ancestors) keeps how each was (deleted_at,
-- delete_batch, folder) in its effect; its undo deletes them again, as they were.
declare
  actor uuid:=auth.uid(); tid text:=op->>'id'; n bigint:=(mark->>'s')::bigint;
  day_key date; pct integer; now_ms bigint:=(mark->>'t')::bigint;
  task flowme_private.tu_tasks_v1%rowtype;
  rec flowme_private.tu_day_records_v1%rowtype;
  original flowme_private.tu_ops_v1%rowtype;
  done_values jsonb; prev jsonb; revived boolean; tombstone boolean:=false;
  v3 boolean:=op ?| array['amount','add','started','end'];
  additive boolean:=op ? 'add' and not op ? 'amount';
  stale boolean; ending text:=op->>'end';
  live boolean; goal jsonb; amt numeric; started timestamptz; kind text; st text; carried numeric; add_value numeric;
  e jsonb; cur_done jsonb; done_mark jsonb:=mark; writes_ending boolean:=true;
  prev_amount numeric; total numeric; day_change numeric; carry numeric; later_before jsonb:='[]'; b jsonb;
  r_day date; r_amount numeric; r_pct integer; r_next numeric; r_new_pct integer; r_ver bigint;
  rec_ver bigint; rec_rver bigint; t_ver bigint; w_at bigint:=now_ms; w_dev text:=mark->>'d'; w_ver jsonb; unmark boolean:=false;
  w_rver jsonb:=pg_catalog.to_jsonb((mark->>'s')::bigint); del_rows jsonb; r_rver bigint;
begin
  if not flowme_private.tu_uint_internal_v1(op->'percent') or (op->>'percent')::numeric>100
     or op->>'day' is null or not flowme_private.tu_date_internal_v1(op->'day') then raise exception using errcode='TU001',message='shape'; end if;
  if (op ? 'amount' and flowme_private.tu_amount_valid_v1(op->'amount') is not true)
     or (op ? 'add' and flowme_private.tu_amount_delta_valid_v1(op->'add') is not true)
     or (op ? 'amount' and op ? 'add')
     or (op ? 'end' and coalesce(op->>'end','') not in ('full','partial','open'))
     or (op ? 'started' and not (flowme_private.tu_keys_internal_v1(op->'started',array['from','to'])
          and (op#>'{started,from}'='null'::jsonb)<>(op#>'{started,to}'='null'::jsonb)
          and (op#>'{started,from}'='null'::jsonb or flowme_private.tu_stamp_valid_v1(op#>'{started,from}'))
          and (op#>'{started,to}'='null'::jsonb or flowme_private.tu_stamp_valid_v1(op#>'{started,to}'))))
     or (op ? 'undoOf' and v3) then raise exception using errcode='TU001',message='shape'; end if;
  day_key:=(op->>'day')::date; pct:=(op->>'percent')::integer;
  if day_key>(pg_catalog.now() at time zone 'UTC')::date+1 then raise exception using errcode='TU001',message='today'; end if;
  select t.* into task from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=tid;
  if not found then raise exception using errcode='TU001',message='missing'; end if;
  select r.* into rec from flowme_private.tu_day_records_v1 r where r.owner_id=actor and r.task_id=tid and r.day=day_key;
  rec_ver:=case when (rec.ext#>>'{version,row}')::bigint=rec.seq then (rec.ext#>>'{version,s}')::bigint else rec.seq end;
  rec_rver:=coalesce((rec.ext->>'recVer')::bigint,rec_ver);
  t_ver:=coalesce((task.ext->>'recVer')::bigint,(task.groups->'done'->>'s')::bigint,task.seq);
  stale:=coalesce(((task.groups->'done'->>'s')::bigint>(op->>'base')::bigint and task.groups->'done'->>'d'<>mark->>'d'
      and (task.groups->'done'->>'t')::bigint>now_ms),false)
    or coalesce((rec.deleted_at is null and rec_rver>(op->>'base')::bigint and rec.device_id<>mark->>'d' and rec.at_ms>now_ms),false);
  if stale and not additive and not op ? 'undoOf' then return '{"result":"kept-other"}'; end if;
  if stale and additive then ending:=null; end if;
  live:=rec.task_id is not null and rec.deleted_at is null;
  amt:=case when live then rec.amount end; started:=case when live then rec.started_at end; kind:=case when live then rec.done_kind end;
  cur_done:=pg_catalog.jsonb_build_object('status',task.status,'percent',task.percent,'done_on',task.done_on);
  done_values:=cur_done; pct:=case when live then rec.percent end;
  prev:=pg_catalog.jsonb_build_object('day',day_key,'hadRecord',live,
    'percent',case when rec.deleted_at is null then rec.percent end,'done',cur_done,
    'amount',amt,'started_at',started,'done_kind',kind);
  if op ? 'undoOf' then
    select o.* into original from flowme_private.tu_ops_v1 o join flowme_private.tu_accounts_v1 ac on ac.owner_id=o.owner_id and ac.epoch=o.epoch
      where o.owner_id=actor and o.op_id=op->>'undoOf' and o.kind='record.put' and o.entity_id=tid and o.device_id=mark->>'d';
    if original.op_id is null or original.result not in ('applied','revived') or original.effect->>'day' is distinct from op->>'day'
       or original.effect ? 'undone_by' then raise exception using errcode='TU001',message='undo-missing'; end if;
    e:=original.effect;
    -- Only while nobody has changed the task's record state since the command: the task row's version is still the command's
    -- and no day row of the task has a newer one.
    -- A deleted task was changed since (the command left it live), whatever the versions say (a delete made while this
    -- migration was rolled back moves none).
    if task.deleted_at is not null or t_ver is distinct from coalesce((e->>'s')::bigint,original.seq)
       or exists(select 1 from flowme_private.tu_day_records_v1 r where r.owner_id=actor and r.task_id=tid
         and (case when (r.ext#>>'{version,row}')::bigint=r.seq then (r.ext#>>'{version,s}')::bigint else r.seq end)>coalesce((e->>'s')::bigint,original.seq)) then
      return '{"result":"kept-other"}'; end if;
    -- r9 (Neon r6e P1): every task the command revived (e->'del') too — still live, its version the command's, none of its
    -- day rows newer. One of them changed since: the whole undo is skipped, nothing is put back.
    if e ? 'del' and exists(select 1 from pg_catalog.jsonb_array_elements(e->'del') x(v)
        left join flowme_private.tu_tasks_v1 t on t.owner_id=actor and t.id=x.v->>0
        where x.v->>0<>tid and (t.id is null or t.deleted_at is not null
          or coalesce((t.ext->>'recVer')::bigint,(t.groups->'done'->>'s')::bigint,t.seq) is distinct from coalesce((e->>'s')::bigint,original.seq)
          or exists(select 1 from flowme_private.tu_day_records_v1 r where r.owner_id=actor and r.task_id=t.id
            and (case when (r.ext#>>'{version,row}')::bigint=r.seq then (r.ext#>>'{version,s}')::bigint else r.seq end)>coalesce((e->>'s')::bigint,original.seq)))) then
      return '{"result":"kept-other"}'; end if;
    update flowme_private.tu_ops_v1 o set effect=o.effect||pg_catalog.jsonb_build_object('undone_by',op->>'opId')
      where o.owner_id=actor and o.op_id=original.op_id;
    -- Exactly as the command found it: the ending, the day record, every later day it moved, and the done mark.
    done_values:=e->'done'; pct:=(e->>'percent')::integer;
    if e ?| array['amount','started_at','done_kind'] then
      amt:=(e->>'amount')::numeric; started:=(e->>'started_at')::timestamptz; kind:=e->>'done_kind';
    end if;
    tombstone:=not (e->>'hadRecord')::boolean and rec.moved_unit is null and rec.memo is null and rec.do_time is null and rec.done_subtask_ids is null
      and amt is null and started is null and kind is null;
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
  else
    -- A timer starts or stops only while the stored start is still what this device saw (two devices stopping it count once).
    if op ? 'started' and started is distinct from (op#>>'{started,from}')::timestamptz then return '{"result":"kept-other"}'; end if;
    goal:=case when pg_catalog.jsonb_typeof(task.own_values->'goal')='object' and task.own_values#>>'{goal,unit}'<>'%' then task.own_values->'goal' end;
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
      -- The command decides the ending (끝냄 · 여기까지 · 완료 풀기, a number); a timer alone leaves it.
      writes_ending:=ending is not null or op ? 'amount' or op ? 'add';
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
    if done_values->>'status'<>'done' then kind:=null; end if;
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
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(t.id,t.deleted_at,t.delete_batch,t.folder_id)) into del_rows
      from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.deleted_at is not null and t.id in (
        with recursive chain(id,parent_id) as (
          select x.id,x.parent_id from flowme_private.tu_tasks_v1 x where x.owner_id=actor and x.id=tid
          union select p.id,p.parent_id from chain c join flowme_private.tu_tasks_v1 p on p.owner_id=actor and p.id=c.parent_id)
        select c.id from chain c);
    prev:=prev||case when del_rows is not null then pg_catalog.jsonb_build_object('del',del_rows) else '{}'::jsonb end;
    prev:=prev||pg_catalog.jsonb_build_object('s',n,'mark',task.groups->'done','tver',t_ver)
      ||case when rec.task_id is not null then pg_catalog.jsonb_build_object('at',rec.at_ms,'dev',rec.device_id,'ver',rec_ver,'rver',rec_rver) else '{}'::jsonb end
      ||case when pg_catalog.jsonb_array_length(later_before)>0 then pg_catalog.jsonb_build_object('later',later_before) else '{}'::jsonb end;
  end if;
  revived:=flowme_private.tu_revive_internal_v1(tid,n);
  perform flowme_private.tu_write_internal_v1(tid,done_values,case when unmark then '{}'::jsonb else pg_catalog.jsonb_build_object('done',done_mark) end,n);
  -- What the command revived goes back to deleted, as it was (r8).
  if op ? 'undoOf' and e ? 'del' then
    update flowme_private.tu_tasks_v1 t set deleted_at=(x.v->>1)::timestamptz,delete_batch=x.v->>2,folder_id=x.v->>3,seq=n,updated_at=pg_catalog.now()
      from pg_catalog.jsonb_array_elements(e->'del') x(v) where t.owner_id=actor and t.id=x.v->>0;
  end if;
  -- An undo puts back the task's record version before its command (tu_record_version_v1 keeps a recVer set this way), and a
  -- task that had no done mark has none again.
  if op ? 'undoOf' and (unmark or e ? 'tver') then
    update flowme_private.tu_tasks_v1 t set groups=case when unmark then t.groups-'done' else t.groups end,
      ext=case when e ? 'tver' then t.ext||pg_catalog.jsonb_build_object('recVer',(e->>'tver')::bigint) else t.ext end
      where t.owner_id=actor and t.id=tid;
  end if;
  insert into flowme_private.tu_day_records_v1 as r(owner_id,task_id,day,percent,seq,at_ms,device_id,deleted_at,amount,started_at,done_kind,ext)
    values(actor,tid,day_key,pct,n,w_at,w_dev,case when tombstone then pg_catalog.now() end,amt,started,kind,
      case when w_ver is null then '{}'::jsonb else pg_catalog.jsonb_build_object('version',w_ver) end||pg_catalog.jsonb_build_object('recVer',w_rver))
    on conflict (owner_id,task_id,day) do update set percent=excluded.percent,seq=n,at_ms=w_at,device_id=w_dev,
      deleted_at=excluded.deleted_at,updated_at=pg_catalog.now(),amount=excluded.amount,started_at=excluded.started_at,done_kind=excluded.done_kind,
      ext=(r.ext-'version')||case when w_ver is null then '{}'::jsonb else pg_catalog.jsonb_build_object('version',w_ver) end
        ||pg_catalog.jsonb_build_object('recVer',w_rver);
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
          -- 20261124140000 (Codex r5b): a number, a timer or an ending is the day's own record too; the row stays.
          and r.amount is null and r.started_at is null and r.done_kind is null then pg_catalog.now()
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

create or replace function flowme_private.tu_value_internal_v1(grp text, val jsonb)
returns jsonb language plpgsql immutable security invoker set search_path = ''
as $value$
declare
  fields text[];
  date_field text;
  day_value date;
  unit_value text;
begin
  fields := case grp
    when 'title' then array['title'] when 'memo' then array['memo']
    when 'when' then array['do_unit','do_date','do_time']
    when 'done' then array['status','percent','done_on'] when 'due' then array['due_date']
    when 'folder' then array['folder_id'] when 'order' then array['sort_key']
    when 'notify' then array['notify_off'] when 'parent' then array['parent_id','sort_key']
    when 'extra' then array['own_values']
  end;
  if fields is null or not flowme_private.tu_keys_internal_v1(val, fields) then
    raise exception using errcode = 'TU001', message = 'shape';
  end if;
  foreach date_field in array array['do_date','due_date','done_on'] loop
    if val ? date_field and not flowme_private.tu_date_internal_v1(val->date_field) then
      raise exception using errcode = 'TU001', message = 'date';
    end if;
  end loop;
  if (grp = 'title' and (not flowme_private.tu_text_internal_v1(val->'title', 0, 2000)
          or (val->>'title') ~ '[\r\n]'))
     or (grp = 'memo' and val->'memo' <> 'null'::jsonb
          and not flowme_private.tu_text_internal_v1(val->'memo', 0, 20000))
     or (grp in ('order','parent') and not flowme_private.tu_text_internal_v1(val->'sort_key', 1, 200))
     or (grp = 'parent' and val->'parent_id' <> 'null'::jsonb
          and not flowme_private.tu_text_internal_v1(val->'parent_id', 1, 160))
     or (grp = 'folder' and val->'folder_id' <> 'null'::jsonb
          and not flowme_private.tu_text_internal_v1(val->'folder_id', 1, 160))
     or (grp = 'notify' and pg_catalog.jsonb_typeof(val->'notify_off') <> 'boolean') then
    raise exception using errcode = 'TU001', message = 'shape';
  end if;
  -- extra: null, or an object whose keys are place/cost/supplies/duration and whose values are text of 1..500 characters
  -- (the same rule as lib/flow/task-unit/model/task-extra.ts isExtraValues).
  if grp = 'extra' and val->'own_values' <> 'null'::jsonb then
    if pg_catalog.jsonb_typeof(val->'own_values') <> 'object' or exists (
        select 1 from pg_catalog.jsonb_each(val->'own_values') e(k, v)
        where (e.k = 'goal' and flowme_private.tu_goal_valid_v1(e.v) is not true)
           or (e.k <> 'goal' and (e.k not in ('place','cost','supplies','duration')
           or not flowme_private.tu_text_internal_v1(e.v, 1, 500)))) then
      raise exception using errcode = 'TU001', message = 'shape';
    end if;
  end if;
  if grp = 'done' then
    if not flowme_private.tu_uint_internal_v1(val->'percent')
       or not flowme_private.tu_text_internal_v1(val->'status', 1, 7)
       or val->>'status' not in ('open','done','skipped') then
      raise exception using errcode = 'TU001', message = 'shape';
    end if;
    if (val->'percent')::numeric > 100 or (val->>'status' = 'done' and (val->'percent')::numeric <> 100) then
      raise exception using errcode = 'TU001', message = 'shape';
    end if;
    val := val || pg_catalog.jsonb_build_object('percent',(val->'percent')::int);
  elsif grp = 'when' then
    unit_value := val->>'do_unit';
    day_value := (val->>'do_date')::date;
    if unit_value is null or unit_value not in ('none','day','week','month','year')
        or ((unit_value = 'none') <> (day_value is null))
        or (unit_value = 'week' and extract(isodow from day_value) <> 1)
        or (unit_value in ('month','year') and extract(day from day_value) <> 1)
        or (unit_value = 'year' and extract(month from day_value) <> 1) then
      raise exception using errcode = 'TU001', message = 'date';
    end if;
    if val->'do_time' <> 'null'::jsonb then
      if unit_value <> 'day' or pg_catalog.jsonb_typeof(val->'do_time') <> 'string'
         or val->>'do_time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,6})?)?$' then
        raise exception using errcode = 'TU001', message = 'date';
      end if;
      val := val || pg_catalog.jsonb_build_object('do_time', (val->>'do_time')::time);
    end if;
  end if;
  return val;
end;
$value$;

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
    repeat_defaults:=entity||jsonb_build_object('memo',null,'folder_id',null,'time',null,'checklist','[]'::jsonb,'notify_off',false,'stopped_on',null,'prev_repeat_id',null);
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
          entries:=jsonb_build_array(jsonb_build_object('kind',k,'key',op->>'newId','row',repeat_defaults||draft||jsonb_build_object('id',op->>'newId','prev_repeat_id',rid)));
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
        if not flowme_private.tu_keys_internal_v1(patch,'{}',array['status','percent','memo','time','title_snapshot','done_on','done_item_ids','detached_task_id','item','amount','started_at','done_kind'])
          or patch ? 'status' and coalesce(patch->>'status','') not in ('open','done','skipped','detached')
          or patch ? 'percent' and (not flowme_private.tu_uint_internal_v1(patch->'percent') or (patch->>'percent')::numeric>100)
          or patch ? 'done_on' and patch->>'done_on' is not null and not flowme_private.tu_date_internal_v1(patch->'done_on')
          or patch ? 'memo' and patch->>'memo' is not null and not flowme_private.tu_text_internal_v1(patch->'memo',0,20000)
          or patch ? 'time' and patch->>'time' is not null and patch->>'time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,6})?)?$'
          or patch ? 'title_snapshot' and (not flowme_private.tu_text_internal_v1(patch->'title_snapshot',1,2000) or patch->>'title_snapshot' ~ '[\r\n]')
          or (patch ? 'item' and patch ? 'done_item_ids')
          or patch ? 'amount' and patch->'amount'<>'null'::jsonb and flowme_private.tu_amount_valid_v1(patch->'amount') is not true
          or patch ? 'started_at' and patch->'started_at'<>'null'::jsonb and flowme_private.tu_stamp_valid_v1(patch->'started_at') is not true
          or patch ? 'done_kind' and patch->>'done_kind' is not null and patch->>'done_kind' not in ('full','partial') then raise exception using errcode='TU001',message='shape';end if;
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
            text_marks:=jsonb_build_object('title_snapshot',prior_mark,'memo',prior_mark);
          end if;
        else text_marks:='{}'::jsonb;end if;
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
        -- 20261124140000 (Neon review of 17819716): the round's version (after an undo, the one it put back) against base;
        -- r9 (Neon r6e P2-2): its record version when it has one, so a memo or another non-record write does not make a number stale.
        if old->>'deleted_at' is null and old->>'device_id'<>device and coalesce((old#>>'{ext,recVer}')::bigint,case when (old#>>'{ext,version,row}')::bigint=(old->>'seq')::bigint then (old#>>'{ext,version,s}')::bigint else (old->>'seq')::bigint end)>(op->>'base')::bigint
          and (old->>'at_ms')::bigint>(mark->>'t')::bigint and not(patch ? 'item') then
          -- 20261124140000 (Codex int-g r2): every field of a command applies; with a newer change elsewhere an add still lands
          -- and that change keeps its ending.
          if op ? 'add' then patch:=patch-array['status','percent','done_on','done_kind'];
          elsif incoming_fields=0 then return '{"result":"kept-other"}';
          elsif exists(select 1 from jsonb_object_keys(patch) as property_name(name)
            where property_name.name not in ('memo','title_snapshot')) then raise exception using errcode='TU001',message='exists'; end if;
        end if;
        fresh:=fresh||jsonb_build_object('ext',coalesce(fresh->'ext','{}'::jsonb)||jsonb_build_object('textMarks',text_marks));
        fresh:=fresh||(patch-'item')||jsonb_build_object('at_ms',(mark->>'t')::bigint,'device_id',device,'deleted_at',null);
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
        -- Codex r5b (r6): a timer alone never changes how a round ended; a number or an ending does.
        if (op ? 'add' or patch ?| array['amount','done_kind']) and progress_goal is not null and not patch ? 'status' and fresh->>'amount' is not null then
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
        if op ? 'add' or patch ?| array['amount','done_kind'] or fresh->>'done_kind' is not null then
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

create or replace function flowme_private.tu_repeat_valid_stage3(r jsonb)
returns boolean language plpgsql immutable security invoker set search_path = ''
as $body$
declare rule jsonb:=r->'rule'; f text:=rule->>'freq'; ending jsonb:=r->'ends'; items jsonb:=coalesce(r->'checklist','[]'); a jsonb; v jsonb;
begin
  if rule ? 'interval' then
    if not flowme_private.tu_uint_internal_v1(rule->'interval') or f not in ('daily','weekly','monthly')
      or (rule->>'interval')::numeric not between 1 and (case f when 'daily' then 365 when 'weekly' then 52 else 24 end)
      or rule ?| array['period_only','nth'] or f='weekly' and jsonb_array_length(rule->'weekdays')<>1 then return false;end if;
    return flowme_private.tu_repeat_valid_stage3(jsonb_set(r,'{rule}',rule-'interval'));
  end if;
  if not flowme_private.tu_keys_internal_v1(r,array['title','rule','ends','start_date'],array['memo','folder_id','time','checklist','notify_off','goal'])
    or (r ? 'goal' and r->'goal'<>'null'::jsonb and flowme_private.tu_goal_valid_v1(r->'goal') is not true)
    or not flowme_private.tu_text_internal_v1(r->'title',1,2000) or r->>'title' ~ '[\r\n]'
    or not flowme_private.tu_date_internal_v1(r->'start_date') or r->>'start_date' is null
    or (r ? 'memo' and r->>'memo' is not null and not flowme_private.tu_text_internal_v1(r->'memo',0,20000))
    or (r ? 'time' and r->>'time' is not null and r->>'time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,6})?)?$')
    or (r ? 'notify_off' and jsonb_typeof(r->'notify_off') is distinct from 'boolean')
    or jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items)>500 then return false; end if;
  for a in select value from jsonb_array_elements(items) loop
    if not flowme_private.tu_keys_internal_v1(a,array['id','title']) or not flowme_private.tu_text_internal_v1(a->'id',1,160)
       or not flowme_private.tu_text_internal_v1(a->'title',1,2000) or a->>'title' ~ '[\r\n]' then return false; end if;
  end loop;
  if (select count(distinct e->>'id') from jsonb_array_elements(items)e)<>jsonb_array_length(items) then return false; end if;
  if ending->>'kind'='none' then
    if not flowme_private.tu_keys_internal_v1(ending,array['kind']) then return false; end if;
  elsif ending->>'kind'='until' then
    if not flowme_private.tu_keys_internal_v1(ending,array['kind','date']) or not flowme_private.tu_date_internal_v1(ending->'date')
      or ending->>'date' is null or ending->>'date'<r->>'start_date' then return false; end if;
  elsif ending->>'kind'='count' then
    if not flowme_private.tu_keys_internal_v1(ending,array['kind','count']) or not flowme_private.tu_uint_internal_v1(ending->'count')
      or (ending->>'count')::numeric not between 1 and 1000000 then return false; end if;
  else return false; end if;
  if f in ('daily','weekdays') then return flowme_private.tu_keys_internal_v1(rule,array['freq']); end if;
  if f in ('weekly','monthly') and rule->'period_only'='true'::jsonb then return flowme_private.tu_keys_internal_v1(rule,array['freq','period_only']); end if;
  if f='weekly' then
    a:=rule->'weekdays';
    return flowme_private.tu_keys_internal_v1(rule,array['freq','weekdays']) and jsonb_typeof(a)='array' and jsonb_array_length(a) between 1 and 7
      and not exists(select 1 from jsonb_array_elements(a)e where jsonb_typeof(e)<>'number' or e::text !~ '^[1-7]$')
      and (select count(distinct e) from jsonb_array_elements(a)e)=jsonb_array_length(a);
  end if;
  if f='monthly' and rule ? 'nth' then
    v:=rule->'nth';
    return flowme_private.tu_keys_internal_v1(rule,array['freq','nth']) and flowme_private.tu_keys_internal_v1(v,array['week','weekday'])
      and (v->'week')::text ~ '^(-1|[1-5])$' and (v->'weekday')::text ~ '^[1-7]$';
  end if;
  return f in ('monthly','yearly') and flowme_private.tu_uint_internal_v1(rule->'month_day') and (rule->>'month_day')::int between 1 and 31
    and (f='monthly' and flowme_private.tu_keys_internal_v1(rule,array['freq','month_day'])
      or f='yearly' and flowme_private.tu_keys_internal_v1(rule,array['freq','month','month_day'])
        and flowme_private.tu_uint_internal_v1(rule->'month') and (rule->>'month')::int between 1 and 12);
exception when data_exception then return false;
end;
$body$;

create or replace function flowme_private.tu_write_stage3(k text, v jsonb)
returns void language plpgsql volatile security invoker set search_path = ''
as $body$
declare actor uuid:=auth.uid();
begin
  case k
  when 'repeat' then
    insert into flowme_private.tu_repeats_v1 select r.* from jsonb_populate_record(null::flowme_private.tu_repeats_v1, v||jsonb_build_object('owner_id',actor)) r
      on conflict (owner_id,id) do update set "goal"=excluded."goal", "folder_id"=excluded."folder_id", "title"=excluded."title", "memo"=excluded."memo", "time"=excluded."time", "checklist"=excluded."checklist", "rule"=excluded."rule", "start_date"=excluded."start_date", "ends"=excluded."ends", "stopped_on"=excluded."stopped_on", "prev_repeat_id"=excluded."prev_repeat_id", "notify_off"=excluded."notify_off", "origin"=excluded."origin", "ext"=excluded."ext", "groups"=excluded."groups", "delete_batch"=excluded."delete_batch", "seq"=excluded."seq", "created_at"=excluded."created_at", "updated_at"=excluded."updated_at", "deleted_at"=excluded."deleted_at";
  when 'occurrence' then
    insert into flowme_private.tu_occurrences_v1 select r.* from jsonb_populate_record(null::flowme_private.tu_occurrences_v1, v||jsonb_build_object('owner_id',actor)) r
      on conflict (owner_id,repeat_id,day) do update set "amount"=excluded."amount", "started_at"=excluded."started_at", "done_kind"=excluded."done_kind", "status"=excluded."status", "percent"=excluded."percent", "time"=excluded."time", "title_snapshot"=excluded."title_snapshot", "done_on"=excluded."done_on", "done_item_ids"=excluded."done_item_ids", "detached_task_id"=excluded."detached_task_id", "memo"=excluded."memo", "ext"=excluded."ext", "at_ms"=excluded."at_ms", "device_id"=excluded."device_id", "seq"=excluded."seq", "created_at"=excluded."created_at", "updated_at"=excluded."updated_at", "deleted_at"=excluded."deleted_at";
  when 'dayMemo' then
    insert into flowme_private.tu_day_memos_v1 select r.* from jsonb_populate_record(null::flowme_private.tu_day_memos_v1, v||jsonb_build_object('owner_id',actor)) r
      on conflict (owner_id,id) do update set "day"=excluded."day", "folder_id"=excluded."folder_id", "body"=excluded."body", "sort_key"=excluded."sort_key", "origin"=excluded."origin", "ext"=excluded."ext", "groups"=excluded."groups", "delete_batch"=excluded."delete_batch", "seq"=excluded."seq", "created_at"=excluded."created_at", "updated_at"=excluded."updated_at", "deleted_at"=excluded."deleted_at";
  when 'preferences' then update flowme_private.tu_accounts_v1 a set settings=v->'settings',settings_seq=(v->>'seq')::bigint,
    settings_at=(v->>'updated_at')::timestamptz where a.owner_id=actor;
  else raise exception using errcode='TU001',message='shape';
  end case;
end;
$body$;
revoke all on function flowme_private.tu_write_stage3(text,jsonb) from public, anon, authenticated, service_role;

create or replace function flowme_private.tu_backup_document_v1()
returns jsonb language plpgsql stable security invoker set search_path='' set row_security=off
as $backup$
declare actor uuid:=auth.uid(); table_rows jsonb; head jsonb; totals jsonb; wire text; owner_ref text:='~flowme-tu-owner~';
begin
  if actor is null then raise insufficient_privilege;end if;
  select jsonb_build_object(
    'tu_accounts_v1',coalesce((select jsonb_agg(to_jsonb(row_data)) from (
      select r.state,r.epoch,r.seq,r.purge_floor,r.schema_version,r.migration_id,r.moved_at,r.return_until,
        r.settings,r.created_at,r.updated_at,r.settings_seq,r.settings_at
        from flowme_private.tu_accounts_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_folders_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (
      select r.id,r.parent_id,r.title,r.color,r.icon,r.end_date,r.pinned,r.sort_key,
        r.closed_on,r.source,r.ext,r.groups,r.seq,r.created_at,r.updated_at,r.deleted_at,
        r.delete_batch
        from flowme_private.tu_folders_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_tasks_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (
      select r.id,r.parent_id,r.folder_id,r.title,r.memo,r.status,r.percent,r.done_on,
        r.do_unit,r.do_date,r.do_time,r.due_date,r.wait_since,r.sort_key,r.first_date,r.postpone_count,
        r.moved_by_hand,r.notify_off,r.repeat_from,r.origin,r.own_values,r.ext,r.groups,r.seq,
        r.created_at,r.updated_at,r.deleted_at,r.delete_batch
        from flowme_private.tu_tasks_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_day_records_v1',coalesce((select jsonb_agg(to_jsonb(row_data)-flowme_private.tu_quiet_progress_v1(row_data.amount,row_data.started_at,row_data.done_kind) order by row_data.seq,row_data.task_id,row_data.day) from (
      select r.task_id,r.day,r.percent,r.moved_to,r.moved_unit,r.late_days,r.memo,r.do_time,
        r.done_subtask_ids,r.source,r.ext,r.at_ms,r.device_id,r.seq,r.created_at,r.updated_at,r.amount,r.started_at,r.done_kind,
        r.deleted_at
        from flowme_private.tu_day_records_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_ops_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.op_id) from (
      select r.op_id,r.cmd_id,r.batch_id,r.epoch,r.seq,r.device_id,r.kind,r.entity_id,
        r.payload,r.result,r.effect,r.client_at,r.server_at
        from flowme_private.tu_ops_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_conflicts_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (
      select r.id,r.entity,r.entity_id,r.grp,r.kept,r.other,r.ext,r.seq,
        r.created_at,r.updated_at,r.resolved_at,r.resolution,r.resolved_by
        from flowme_private.tu_conflicts_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_repeats_v1',coalesce((select jsonb_agg(to_jsonb(row_data)-flowme_private.tu_quiet_goal_v1(row_data.goal) order by row_data.seq,row_data.id) from (
      select r.id,r.folder_id,r.title,r.memo,r."time",r.checklist,r.rule,r.start_date,
        r.ends,r.stopped_on,r.prev_repeat_id,r.notify_off,r.origin,r.ext,r.groups,r.delete_batch,r.goal,
        r.seq,r.created_at,r.updated_at,r.deleted_at
        from flowme_private.tu_repeats_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_occurrences_v1',coalesce((select jsonb_agg(to_jsonb(row_data)-flowme_private.tu_quiet_progress_v1(row_data.amount,row_data.started_at,row_data.done_kind) order by row_data.seq,row_data.repeat_id,row_data.day) from (
      select r.repeat_id,r.day,r.status,r.percent,r."time",r.title_snapshot,r.done_on,r.done_item_ids,
        r.detached_task_id,r.memo,r.ext,r.at_ms,r.device_id,r.seq,r.created_at,r.updated_at,r.amount,r.started_at,r.done_kind,
        r.deleted_at
        from flowme_private.tu_occurrences_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_day_memos_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (
      select r.id,r.day,r.folder_id,r.body,r.sort_key,r.origin,r.ext,r.groups,
        r.delete_batch,r.seq,r.created_at,r.updated_at,r.deleted_at
        from flowme_private.tu_day_memos_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_migrations_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.committed_at,row_data.id) from (
      select r.id,r.status,r.rules_version,r.source_revision,r.source_token,r.request_hash,r.preview_digest,r.snapshot,
        r.answers,r.counts,r.checks,r.retained_repeat_days,r.seq_at_commit,r.discarded,r.committed_at,r.returned_at,
        r.return_fence
        from flowme_private.tu_migrations_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_migration_ledger_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.migration_id,row_data.doc_id,row_data.line_index) from (
      select r.migration_id,r.doc_id,r.line_index,r.line_id,r.raw,r.kind,r.dest,r.dest_id,
        r.dest_field,r.note
        from flowme_private.tu_migration_ledger_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_review_items_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.migration_id,row_data.doc_id,row_data.line_index,row_data.id) from (
      select r.migration_id,r.id,r.source,r.doc_id,r.line_id,r.line_index,r.raw,r.reason,
        r.state,r.resolution,r.seq,r.created_at,r.resolved_at
        from flowme_private.tu_review_items_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_flow_imports_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (
      select r.id,r.folder_id,r.flow_ref,r.anchor_date,r.items,r.paused_at,r.push_choice,r.seq,
        r.created_at,r.updated_at
        from flowme_private.tu_flow_imports_v1 r where r.owner_id=actor) row_data),'[]'::jsonb)
,
    'tu_flows_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (select r.id,r.source_folder_id,r.current_version_id,r.archived,r.derived_from,r.seq,r.created_at,r.updated_at
      from flowme_private.tu_flows_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_flow_versions_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (select r.id,r.flow_id,r.number,r.status,r.title,r.summary,r.anchor,r.steps,r.source,r.author_label,r.ext,r.seq,r.created_at,r.published_at
      from flowme_private.tu_flow_versions_v1 r where r.owner_id=actor) row_data),'[]'::jsonb)
  ) into table_rows;
  head:=table_rows#>'{tu_accounts_v1,0}';
  select jsonb_object_agg(t.name,jsonb_array_length(t.rows_value)) into totals from jsonb_each(table_rows) t(name,rows_value);
  wire:=table_rows::text;
  -- Rebinding the one token to the restoring owner recreates account references inside old snapshots and receipt payloads.
  while strpos(wire,owner_ref)>0 loop owner_ref:='~flowme-tu-owner~'||flowme_private.tu_migration_hash_v1(owner_ref);end loop;
  return jsonb_build_object('format','flowme-tu-backup/2','schemaVersion',coalesce((head->>'schema_version')::int,1),
    'scope','server-snapshot','exportedAt',statement_timestamp(),'state',coalesce(head->>'state','legacy'),
    'epoch',coalesce((head->>'epoch')::int,0),'cursor',coalesce((head->>'seq')::bigint,0),
    'ownerRef',owner_ref,'counts',totals,'tables',replace(wire,actor::text,owner_ref)::jsonb);
end;
$backup$;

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
 ('draft.create','draft.save','draft.discard','flow.publish','flow.withdraw','import.create','import.again','import.pause','import.resume','import.anchor','import.move','import.undo','import.restore','import.resetPush')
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
 insert into flowme_private.tu_repeats_v1(owner_id,id,folder_id,title,memo,"time",checklist,rule,start_date,ends,stopped_on,prev_repeat_id,notify_off,origin,ext,groups,delete_batch,seq,created_at,updated_at,deleted_at,goal)
  select actor,r.id,r.folder_id,r.title,r.memo,r."time",r.checklist,r.rule,r.start_date,r.ends,r.stopped_on,r.prev_repeat_id,r.notify_off,r.origin,r.ext,r.groups,r.delete_batch,r.seq,r.created_at,r.updated_at,r.deleted_at,r.goal
  from jsonb_populate_recordset(null::flowme_private.tu_repeats_v1,data_rows->'repeats') r
  on conflict(owner_id,id) do update set goal=excluded.goal,folder_id=excluded.folder_id,title=excluded.title,memo=excluded.memo,"time"=excluded."time",checklist=excluded.checklist,rule=excluded.rule,start_date=excluded.start_date,ends=excluded.ends,stopped_on=excluded.stopped_on,prev_repeat_id=excluded.prev_repeat_id,notify_off=excluded.notify_off,origin=excluded.origin,ext=excluded.ext,groups=excluded.groups,delete_batch=excluded.delete_batch,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at;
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

create or replace function flowme_private.tu_flow_project_v1(source_flow text,source_version text)
returns jsonb language sql stable security invoker set search_path=''
as $pub$
 select jsonb_build_object('flowId',h.id,'versionId',v.id,'number',v.number,'publishedAt',v.published_at,
   'title',v.title,'summary',v.summary,'anchor',v.anchor,'authorLabel',v.author_label,
   'source',jsonb_build_object('kind',v.source->>'kind','label',v.source->>'label','url',v.source->>'url'),
   'steps',coalesce((select jsonb_agg(jsonb_build_object('id',j.s->>'id','title',j.s->>'title','description',j.s->>'description',
    'completion',j.s->>'completion','sourceUrl',j.s->>'sourceUrl','caution',j.s->>'caution',
    'when',jsonb_build_object('unit',j.s#>>'{when,unit}','offset',j.s#>'{when,offset}'),'time',j.s->>'time','dueOffset',j.s->'dueOffset',
    'subchecks',coalesce((select jsonb_agg(jsonb_build_object('id',c.x->>'id','title',c.x->>'title') order by c.n)
      from jsonb_array_elements(j.s->'subchecks') with ordinality c(x,n)),'[]'::jsonb),
    'repeat',case when jsonb_typeof(j.s->'repeat')='object' then jsonb_build_object('count',j.s#>'{repeat,count}','untilOffset',j.s#>'{repeat,untilOffset}',
      'rule',(select jsonb_object_agg(k.key,case when k.key='nth' then jsonb_build_object('week',k.value->'week','weekday',k.value->'weekday') else k.value end)
        from jsonb_each(j.s#>'{repeat,rule}') k where k.key in ('freq','interval','weekdays','month_day','nth','month','period_only'))) end
    )
    -- 20261124140000: a step's goal (target, unit), only when it has one. Recorded numbers are never part of a Flow.
    ||case when jsonb_typeof(j.s#>'{goal,target}')='number' and jsonb_typeof(j.s#>'{goal,unit}')='string' then jsonb_build_object('goal',jsonb_build_object('target',j.s#>'{goal,target}','unit',j.s#>>'{goal,unit}')) else '{}'::jsonb end
    order by j.n) from jsonb_array_elements(v.steps) with ordinality j(s,n)),'[]'::jsonb))
  -- 20261124100000: the plan text, only when the version has one.
  || case when jsonb_typeof(v.ext->'planText')='string' and char_length(v.ext->>'planText') between 1 and 20000
       then jsonb_build_object('planText',v.ext->>'planText') else '{}'::jsonb end
  -- 20261124100000: the page's words, only when the version has them; six named keys, each rebuilt here: a string (else ''),
  -- a date (else null), one of four picture names with its label (else null).
  || case when jsonb_typeof(v.ext->'page')='object' then jsonb_build_object('page',jsonb_build_object(
       'check',case when jsonb_typeof(v.ext#>'{page,check}')='string' then left(v.ext#>>'{page,check}',40) else '' end,
       'warn',case when jsonb_typeof(v.ext#>'{page,warn}')='string' then left(v.ext#>>'{page,warn}',1000) else '' end,
       'where',case when jsonb_typeof(v.ext#>'{page,where}')='string' then left(v.ext#>>'{page,where}',1000) else '' end,
       'left',case when jsonb_typeof(v.ext#>'{page,left}')='string' then left(v.ext#>>'{page,left}',1000) else '' end,
       'checkedOn',case when jsonb_typeof(v.ext#>'{page,checkedOn}')='string' and v.ext#>>'{page,checkedOn}' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         then v.ext#>'{page,checkedOn}' else 'null'::jsonb end,
       'cover',case when jsonb_typeof(v.ext#>'{page,cover,kind}')='string' and v.ext#>>'{page,cover,kind}' in ('bag','walk','car','box')
         and jsonb_typeof(v.ext#>'{page,cover,label}')='string'
         then jsonb_build_object('kind',v.ext#>>'{page,cover,kind}','label',left(v.ext#>>'{page,cover,label}',60)) else 'null'::jsonb end))
     else '{}'::jsonb end
 from flowme_private.tu_flows_v1 h join flowme_private.tu_flow_versions_v1 v on v.owner_id=h.owner_id and v.flow_id=h.id
 where h.id=source_flow and not h.archived and v.status='published' and v.id=h.current_version_id
   and (source_version is null or source_version=v.id);
$pub$;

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

    union all select t.seq from flowme_private.tu_repeats_v1 t where t.owner_id=actor and t.seq>cursor_seq and t.seq<=hi
    union all select t.seq from flowme_private.tu_occurrences_v1 t where t.owner_id=actor and t.seq>cursor_seq and t.seq<=hi
    union all select t.seq from flowme_private.tu_day_memos_v1 t where t.owner_id=actor and t.seq>cursor_seq and t.seq<=hi
    union all select a.settings_seq from flowme_private.tu_accounts_v1 a where a.owner_id=actor and a.settings_seq>cursor_seq and a.settings_seq<=hi
  ) s order by s.seq offset (case when for_apply then max_rows else max_rows - 1 end) limit 1;
  next_seq := coalesce(cutoff, hi);
  if not for_apply or (cutoff is null and not exists(select 1 from flowme_private.tu_accounts_v1 a where a.owner_id=actor and a.purge_floor>cursor_seq)) then
    select pg_catalog.jsonb_build_object(
      'tasks', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) - 'owner_id' order by t.seq, t.id collate pg_catalog."C")
        from flowme_private.tu_tasks_v1 t where t.owner_id = actor and t.seq > cursor_seq and t.seq <= next_seq), '[]'::jsonb),
      'folders', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(f) - 'owner_id' order by f.seq, f.id collate pg_catalog."C")
        from flowme_private.tu_folders_v1 f where f.owner_id = actor and f.seq > cursor_seq and f.seq <= next_seq), '[]'::jsonb),
      'dayRecords', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) - 'owner_id' -flowme_private.tu_quiet_progress_v1(r.amount,r.started_at,r.done_kind) order by r.seq, r.task_id collate pg_catalog."C", r.day)
        from flowme_private.tu_day_records_v1 r where r.owner_id = actor and r.seq > cursor_seq and r.seq <= next_seq), '[]'::jsonb)
,
      'repeats', coalesce((select jsonb_agg(to_jsonb(x)-'owner_id'-flowme_private.tu_quiet_goal_v1(x.goal) order by x.seq) from flowme_private.tu_repeats_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
      'occurrences', coalesce((select jsonb_agg(to_jsonb(x)-'owner_id'-flowme_private.tu_quiet_progress_v1(x.amount,x.started_at,x.done_kind) order by x.seq) from flowme_private.tu_occurrences_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
      'dayMemos', coalesce((select jsonb_agg(to_jsonb(x)-'owner_id' order by x.seq) from flowme_private.tu_day_memos_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
      'preferences',coalesce((select jsonb_agg(jsonb_build_object('id','account','seq',a.settings_seq,'updated_at',a.settings_at,'settings',a.settings)) from flowme_private.tu_accounts_v1 a where a.owner_id=actor and a.settings_seq>cursor_seq and a.settings_seq<=next_seq),'[]'::jsonb)
    ) into rows_value;
    -- Keep v1/v2 rows byte-shape compatible until this account actually uses an added row family.
    rows_value:=rows_value-array(select member.name from pg_catalog.jsonb_each(rows_value) as member(name,val)
      where member.name in ('repeats','occurrences','dayMemos','preferences') and member.val='[]'::jsonb);
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) - 'owner_id' order by c.seq, c.id collate pg_catalog."C"), '[]'::jsonb)
    into conflicts_value from flowme_private.tu_conflicts_v1 c where c.owner_id = actor and c.resolved_at is null;
  return pg_catalog.jsonb_build_object('rows', rows_value, 'next', next_seq, 'conflicts', conflicts_value);
end;
$page$;

create or replace function flowme_private.tu_migration_rows_v1(after_seq bigint)
returns jsonb language plpgsql stable security invoker set search_path=''
as $fn$
declare actor uuid:=auth.uid();
begin
  return jsonb_build_object(
    'folders',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.id) from flowme_private.tu_folders_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'tasks',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.id) from flowme_private.tu_tasks_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'dayRecords',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id'-flowme_private.tu_quiet_progress_v1(r.amount,r.started_at,r.done_kind) order by r.seq,r.task_id,r.day) from flowme_private.tu_day_records_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'repeats',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id'-flowme_private.tu_quiet_goal_v1(r.goal) order by r.seq,r.id) from flowme_private.tu_repeats_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'occurrences',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id'-flowme_private.tu_quiet_progress_v1(r.amount,r.started_at,r.done_kind) order by r.seq,r.repeat_id,r.day) from flowme_private.tu_occurrences_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'dayMemos',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.id) from flowme_private.tu_day_memos_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'imports',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.id) from flowme_private.tu_flow_imports_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'conflicts',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.id) from flowme_private.tu_conflicts_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'operations',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.op_id) from flowme_private.tu_ops_v1 r where r.owner_id=actor and r.seq>after_seq),'[]'::jsonb),
    'reviews',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq,r.migration_id,r.id) from flowme_private.tu_review_items_v1 r where r.owner_id=actor and r.seq>after_seq
      and r.migration_id=(select a.migration_id from flowme_private.tu_accounts_v1 a where a.owner_id=actor)),'[]'::jsonb),
    'preferences',coalesce((select jsonb_agg(jsonb_build_object('id','account','settings',a.settings,'seq',a.settings_seq,'updated_at',a.settings_at)) from flowme_private.tu_accounts_v1 a where a.owner_id=actor and a.settings_seq>after_seq),'[]'::jsonb));
end;
$fn$;
revoke all on function flowme_private.tu_migration_rows_v1(bigint) from public, anon, authenticated, service_role;

create or replace function flowme_private.tu_flow_read_v1(request_key text,source_flow text,source_version text)
returns jsonb language plpgsql stable security definer set search_path='' set row_security=off
as $read$
declare actor uuid:=auth.uid(); account_row flowme_private.tu_accounts_v1%rowtype; snapshot jsonb;receipt jsonb;
begin
 if actor is null or flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
 select a.* into account_row from flowme_private.tu_accounts_v1 a where a.owner_id=actor;
 select jsonb_build_object('state',coalesce(account_row.state,'legacy'),'epoch',coalesce(account_row.epoch,0),'cursor',coalesce(account_row.seq,0),
  'heads',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_flows_v1 r where r.owner_id=actor),'[]'::jsonb),
  'versions',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_flow_versions_v1 r where r.owner_id=actor),'[]'::jsonb),
  'imports',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_flow_imports_v1 r where r.owner_id=actor and jsonb_typeof(r.flow_ref->'flow')='object'),'[]'::jsonb),
  'repeatableFlows',coalesce((select jsonb_agg(h.id) from flowme_private.tu_flows_v1 h where not h.archived and h.current_version_id is not null
    and exists(select 1 from flowme_private.tu_flow_imports_v1 r where r.owner_id=actor and r.flow_ref#>>'{flow,flowId}'=h.id)),'[]'::jsonb),
  'folders',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_folders_v1 r where r.owner_id=actor),'[]'::jsonb),
  'tasks',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_tasks_v1 r where r.owner_id=actor),'[]'::jsonb),
  'repeats',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id'-flowme_private.tu_quiet_goal_v1(r.goal) order by r.seq) from flowme_private.tu_repeats_v1 r where r.owner_id=actor),'[]'::jsonb),
  'occurrences',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id'-flowme_private.tu_quiet_progress_v1(r.amount,r.started_at,r.done_kind) order by r.seq) from flowme_private.tu_occurrences_v1 r where r.owner_id=actor),'[]'::jsonb),
  'dayMemos',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_day_memos_v1 r where r.owner_id=actor),'[]'::jsonb),
  'dayRecords',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id'-flowme_private.tu_quiet_progress_v1(r.amount,r.started_at,r.done_kind) order by r.seq) from flowme_private.tu_day_records_v1 r where r.owner_id=actor),'[]'::jsonb)) into snapshot;
 select jsonb_build_object('hash',o.payload->>'hash','outcome',o.effect) into receipt from flowme_private.tu_ops_v1 o
  where o.owner_id=actor and o.epoch=account_row.epoch and o.op_id='flow-action-'||request_key and o.device_id='flow';
 if flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
 return jsonb_build_object('ok',true,'subject',actor,'snapshot',snapshot,'receipt',receipt,
  'published',case when account_row.state='moved' then flowme_private.tu_flow_project_v1(source_flow,source_version) end);
end;$read$;

do $dry$
declare changed integer; flows integer; records integer; occurrences integer; repeats integer; shapes integer; sent integer;
begin
 select count(*) into changed from dryrun_before_v1 b where flowme_private.tu_flow_project_v1(b.flow_id,null) is distinct from b.projected;
 select count(*) into flows from dryrun_before_v1;
 -- Every existing record, occurrence and repeat goes to the app with exactly the keys and values it had before.
 select count(*) into shapes from ((select 'r' t,to_jsonb(r)-flowme_private.tu_quiet_progress_v1(r.amount,r.started_at,r.done_kind) j from flowme_private.tu_day_records_v1 r
  union all select 'o',to_jsonb(o)-flowme_private.tu_quiet_progress_v1(o.amount,o.started_at,o.done_kind) from flowme_private.tu_occurrences_v1 o
  union all select 'p',to_jsonb(p)-flowme_private.tu_quiet_goal_v1(p.goal) from flowme_private.tu_repeats_v1 p) except all select t,j from dryrun_rows_v1) x;
 select count(*) into sent from dryrun_rows_v1;
 if shapes<>0 then raise exception 'DRYRUN_ROWS_CHANGED %',shapes; end if;
 select count(*) into records from flowme_private.tu_day_records_v1 where amount is not null or started_at is not null or done_kind is not null;
 select count(*) into occurrences from flowme_private.tu_occurrences_v1 where amount is not null or started_at is not null or done_kind is not null;
 select count(*) into repeats from flowme_private.tu_repeats_v1 where goal is not null;
 if changed<>0 then raise exception 'DRYRUN_CHANGED %',changed; end if;
 raise exception 'DRYRUN_OK flows=% rows=% new_values=% % %',flows,sent,records,occurrences,repeats;
end;$dry$;
rollback;
