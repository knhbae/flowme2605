-- FlowMe TU: a task's own extra values (장소 · 비용 · 준비물 · 걸리는 시간) through task.set group "extra".
-- Writes tu_tasks_v1.own_values (an existing jsonb column, unused until now). No table or column change.
-- Replaces three functions with their latest bodies plus the extra group:
--   tu_value_internal_v1  (core_v1)   : 'extra' -> own_values, shape check
--   tu_write_internal_v1  (core_v1)   : also writes own_values from the validated patch
--   tu_edit_internal_v1   (stage2)    : accepts the 'extra' group (a later-wins group, like notify)
-- Owner approval: 2026-11-22 (preview v11, 자세히 보기). Not applied by this change.

begin;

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
        where e.k not in ('place','cost','supplies','duration')
           or not flowme_private.tu_text_internal_v1(e.v, 1, 500)) then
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

create or replace function flowme_private.tu_write_internal_v1(task_id text, patch jsonb, marks jsonb, new_seq bigint)
returns void language plpgsql volatile security invoker set search_path = ''
as $write$
declare actor uuid := auth.uid();
begin
  -- Only validated group fields and the server's own move bookkeeping reach this patch.
  update flowme_private.tu_tasks_v1 t set
    (title, memo, status, percent, done_on, do_unit, do_date, do_time, due_date, folder_id, sort_key,
     notify_off, parent_id, first_date, postpone_count, own_values) =
      (select p.title, p.memo, p.status, p.percent, p.done_on, p.do_unit, p.do_date, p.do_time, p.due_date,
        p.folder_id, p.sort_key, p.notify_off, p.parent_id, p.first_date, p.postpone_count, p.own_values
       from pg_catalog.jsonb_populate_record(t, patch) p),
    groups = t.groups || marks, seq = new_seq, updated_at = pg_catalog.now()
    where t.owner_id = actor and t.id = task_id;
end;
$write$;

create or replace function flowme_private.tu_edit_internal_v1(op jsonb, mark jsonb, task flowme_private.tu_tasks_v1)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $edit$
declare
  actor uuid := auth.uid();
  new_seq bigint := (mark->>'s')::bigint;
  is_move boolean := op->>'kind' = 'task.move';
  group_name text := case when is_move then 'when' else op->>'group' end;
  last_mark jsonb := task.groups->group_name;
  other_device boolean := last_mark->>'d' is distinct from mark->>'d';
  concurrent_edit boolean := other_device and coalesce((last_mark->>'s')::bigint > (op->'base')::bigint, false);
  proposed jsonb;
  current_value jsonb;
  open_id text;
  was_revived boolean;
  original_effect jsonb;
  movement jsonb;
  patch jsonb;
  marks jsonb;
  answer jsonb;
begin
  if is_move then
    if op->>'today' is null or not flowme_private.tu_date_internal_v1(op->'today') then
      raise exception using errcode = 'TU001', message = 'today';
    end if;
    if (op->>'today')::date > (pg_catalog.now() at time zone 'utc')::date + 1 then
      raise exception using errcode = 'TU001', message = 'today';
    end if;
    proposed := flowme_private.tu_value_internal_v1('when', op->'to');
    perform flowme_private.tu_value_internal_v1('order', pg_catalog.jsonb_build_object('sort_key', op->'sort_key'));
  else
    if group_name is null or group_name not in ('title','memo','done','due','folder','order','notify','parent','extra') then
      raise exception using errcode = 'TU001', message = 'shape';
    end if;
    proposed := flowme_private.tu_value_internal_v1(group_name, op->'value');
    if group_name in ('folder','parent') then
      perform flowme_private.tu_refs_internal_v1(task.id, proposed->>'parent_id', proposed->>'folder_id');
    end if;
  end if;
  was_revived := flowme_private.tu_revive_internal_v1(task.id, new_seq);
  if op ? 'undoOf' then
    select o.effect into original_effect from flowme_private.tu_ops_v1 o where o.owner_id = actor
      and o.device_id=mark->>'d' and o.epoch=(select a.epoch from flowme_private.tu_accounts_v1 a where a.owner_id=actor)
      and o.op_id = op->>'undoOf' and o.kind = 'task.move' and o.entity_id = task.id
      and o.result in ('applied','revived') and o.effect ? 'prev' and o.effect->>'undone_by' is null;
    if not found then raise exception using errcode = 'TU001', message = 'undo-missing'; end if;
    proposed := (original_effect->'prev') - array['sort_key','first_date'];
  end if;
  select pg_catalog.jsonb_object_agg(k, pg_catalog.to_jsonb(task)->k) into current_value
    from pg_catalog.jsonb_object_keys(proposed) as keys(k);
  if original_effect is null and proposed = current_value and (not is_move or task.sort_key = op->>'sort_key') then
    if is_move and was_revived then
      -- Undo restores the original placement. Revival itself never gets undone by a move.
      return pg_catalog.jsonb_build_object('result', 'revived', 'effect', pg_catalog.jsonb_build_object(
        'prev', current_value || pg_catalog.jsonb_build_object('sort_key', task.sort_key, 'first_date', task.first_date),
        'postponed', false, 'record_prev', null));
    end if;
    return pg_catalog.jsonb_build_object('result', case when was_revived then 'revived' else 'noop' end);
  end if;
  select c.id into open_id from flowme_private.tu_conflicts_v1 c where c.owner_id = actor and c.entity = 'task'
    and c.entity_id = task.id and c.grp = group_name and c.resolved_at is null;
  if (open_id is not null and other_device) or (concurrent_edit and group_name in ('title','memo','when')) then
    return flowme_private.tu_conflict_internal_v1(task.id, group_name, open_id, current_value, proposed, mark);
  end if;
  if concurrent_edit and (mark->>'t')::bigint < (last_mark->>'t')::bigint then
    return '{"result":"kept-other"}'::jsonb;
  end if;
  patch := proposed;
  marks := pg_catalog.jsonb_build_object(group_name, mark);
  if is_move or group_name = 'parent' then marks := marks || pg_catalog.jsonb_build_object('order', mark); end if;
  answer := pg_catalog.jsonb_build_object('result', case when was_revived then 'revived' else 'applied' end);
  if is_move then
    movement := flowme_private.tu_move_effect_internal_v1(op, mark, task, proposed, original_effect);
    patch := movement->'patch';
    if original_effect is null then answer := answer || pg_catalog.jsonb_build_object('effect', movement->'effect'); end if;
  end if;
  perform flowme_private.tu_write_internal_v1(task.id, patch, marks, new_seq);
  if open_id is not null then
    update flowme_private.tu_conflicts_v1 c set kept = proposed, seq = new_seq, updated_at = pg_catalog.now()
      where c.owner_id = actor and c.id = open_id and c.resolved_at is null;
  end if;
  return answer;
end;
$edit$;

revoke all on function flowme_private.tu_value_internal_v1(text, jsonb) from public, anon, authenticated, service_role;
revoke all on function flowme_private.tu_write_internal_v1(text, jsonb, jsonb, bigint) from public, anon, authenticated, service_role;
revoke all on function flowme_private.tu_edit_internal_v1(jsonb, jsonb, flowme_private.tu_tasks_v1) from public, anon, authenticated, service_role;

commit;
