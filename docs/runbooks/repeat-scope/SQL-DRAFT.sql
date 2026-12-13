-- ============================================================================
-- FlowMe next49: Repeat Scope ('이번만 / 이번부터') Atomic Split & Undo RPCs
-- ============================================================================
-- Status: DESIGN / SQL DRAFT ONLY — NOT APPLIED.
-- Operator runs Section 1 (Pre-Check), takes a backup, applies Section 2 in one
-- transaction, and verifies with Section 3 (Post-Check). Rollback is Section 4.
--
-- Modified existing functions: NONE
-- Modified existing tables:    NONE
-- New tables:                  NONE (reuses flowme_private.tu_ops_v1 for
--                                   request-id idempotency & undo receipts)
--
-- New functions created (6):
--   1. flowme_private.tu_repeat_next_day_v1(uuid, jsonb, date)
--      [SECURITY INVOKER, set search_path = '', revoked from all roles]
--   2. flowme_private.tu_repeat_remaining_count_v1(uuid, jsonb, date)
--      [SECURITY INVOKER, set search_path = '', revoked from all roles]
--   3. flowme_private.tu_repeat_split_scope_v1(text, text)
--      [SECURITY DEFINER, set search_path = '', set row_security = off,
--       granted to authenticated]
--   4. flowme_private.tu_repeat_split_scope_undo_v1(text, text)
--      [SECURITY DEFINER, set search_path = '', set row_security = off,
--       granted to authenticated]
--   5. public.flowme_tu_repeat_split_scope_v1(text, text)
--      [SECURITY INVOKER wrapper, set search_path = '', granted to authenticated]
--   6. public.flowme_tu_repeat_split_scope_undo_v1(text, text)
--      [SECURITY INVOKER wrapper, set search_path = '', granted to authenticated]
--
-- Mirrors:
--   - D:\flowme-claude-scratch\agy-tools\m49\DESIGN.md
--   - lib/flow/task-unit/repeat/scope-plan.ts
--   - lib/flow/task-unit/repeat/scope-client.ts
-- ============================================================================


-- ============================================================================
-- SECTION 1: PRE-CHECK QUERIES (Run READ-ONLY before applying Section 2)
-- ============================================================================
/*
-- 1A. Required tables & optional anchor-series table
select req.rel as object_name,
       pg_catalog.to_regclass(req.rel) is not null as exists_ok,
       req.required
from (values
  ('flowme_private.tu_accounts_v1', true),
  ('flowme_private.tu_repeats_v1', true),
  ('flowme_private.tu_occurrences_v1', true),
  ('flowme_private.tu_tasks_v1', true),
  ('flowme_private.tu_record_notes_v1', true),
  ('flowme_private.tu_time_blocks_v1', true),
  ('flowme_private.tu_ops_v1', true),
  ('flowme_private.alpha_command_signing_keys_v1', true),
  ('flowme_private.tu_anchor_series_v1', false)
) as req(rel, required)
order by req.required desc, req.rel;

-- 1B. Required existing functions (must all be true; NONE are modified by this draft)
select req.sig as function_signature,
       pg_catalog.to_regprocedure(req.sig) is not null as exists_ok
from (values
  ('flowme_private.live_session_v1()'),
  ('flowme_private.tu_keys_internal_v1(jsonb,text[],text[])'),
  ('flowme_private.tu_text_internal_v1(jsonb,integer,integer)'),
  ('flowme_private.tu_uint_internal_v1(jsonb)'),
  ('flowme_private.tu_date_internal_v1(jsonb)'),
  ('flowme_private.tu_millis_internal_v1(jsonb)'),
  ('flowme_private.tu_page_internal_v1(bigint,bigint,integer,boolean)'),
  ('flowme_private.tu_alarm_lunar_v1(integer,integer,integer,boolean)'),
  ('flowme_private.tu_alarm_month_day_v1(jsonb,date)'),
  ('flowme_private.tu_alarm_day_check_v1(uuid,jsonb,date,boolean)')
) as req(sig)
order by req.sig;

-- 1C. Optional newer helpers (detected dynamically at runtime)
select opt.sig as optional_function,
       pg_catalog.to_regprocedure(opt.sig) is not null as installed
from (values
  ('flowme_private.tu_page_internal_v2(bigint,bigint,integer,boolean)'),
  ('flowme_private.tu_undo_floor_v1()')
) as opt(sig)
order by opt.sig;

-- 1D. Confirm none of the 6 new next49 functions exist yet (expect 0 rows on first install)
select n.nspname || '.' || p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' as existing_fn
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where (n.nspname = 'flowme_private' and p.proname in (
         'tu_repeat_next_day_v1',
         'tu_repeat_remaining_count_v1',
         'tu_repeat_split_scope_v1',
         'tu_repeat_split_scope_undo_v1'
       ))
   or (n.nspname = 'public' and p.proname in (
         'flowme_tu_repeat_split_scope_v1',
         'flowme_tu_repeat_split_scope_undo_v1'
       ));
*/


-- ============================================================================
-- SECTION 2: MIGRATION (Apply in a single transaction)
-- ============================================================================
begin;
set local search_path = pg_catalog;
set local lock_timeout = '2s';

-- Prerequisite guard: stop cleanly if any required base table or helper is missing.
do $guard$
declare
  missing text;
begin
  select pg_catalog.string_agg(req.name, ', ' order by req.name) into missing
  from (values
    ('table:flowme_private.tu_accounts_v1', pg_catalog.to_regclass('flowme_private.tu_accounts_v1') is not null),
    ('table:flowme_private.tu_repeats_v1', pg_catalog.to_regclass('flowme_private.tu_repeats_v1') is not null),
    ('table:flowme_private.tu_occurrences_v1', pg_catalog.to_regclass('flowme_private.tu_occurrences_v1') is not null),
    ('table:flowme_private.tu_tasks_v1', pg_catalog.to_regclass('flowme_private.tu_tasks_v1') is not null),
    ('table:flowme_private.tu_record_notes_v1', pg_catalog.to_regclass('flowme_private.tu_record_notes_v1') is not null),
    ('table:flowme_private.tu_time_blocks_v1', pg_catalog.to_regclass('flowme_private.tu_time_blocks_v1') is not null),
    ('table:flowme_private.tu_ops_v1', pg_catalog.to_regclass('flowme_private.tu_ops_v1') is not null),
    ('table:flowme_private.alpha_command_signing_keys_v1', pg_catalog.to_regclass('flowme_private.alpha_command_signing_keys_v1') is not null),
    ('fn:flowme_private.live_session_v1()', pg_catalog.to_regprocedure('flowme_private.live_session_v1()') is not null),
    ('fn:flowme_private.tu_keys_internal_v1', pg_catalog.to_regprocedure('flowme_private.tu_keys_internal_v1(jsonb,text[],text[])') is not null),
    ('fn:flowme_private.tu_text_internal_v1', pg_catalog.to_regprocedure('flowme_private.tu_text_internal_v1(jsonb,integer,integer)') is not null),
    ('fn:flowme_private.tu_uint_internal_v1', pg_catalog.to_regprocedure('flowme_private.tu_uint_internal_v1(jsonb)') is not null),
    ('fn:flowme_private.tu_date_internal_v1', pg_catalog.to_regprocedure('flowme_private.tu_date_internal_v1(jsonb)') is not null),
    ('fn:flowme_private.tu_millis_internal_v1', pg_catalog.to_regprocedure('flowme_private.tu_millis_internal_v1(jsonb)') is not null),
    ('fn:flowme_private.tu_page_internal_v1', pg_catalog.to_regprocedure('flowme_private.tu_page_internal_v1(bigint,bigint,integer,boolean)') is not null),
    ('fn:flowme_private.tu_alarm_lunar_v1', pg_catalog.to_regprocedure('flowme_private.tu_alarm_lunar_v1(integer,integer,integer,boolean)') is not null),
    ('fn:flowme_private.tu_alarm_month_day_v1', pg_catalog.to_regprocedure('flowme_private.tu_alarm_month_day_v1(jsonb,date)') is not null),
    ('fn:flowme_private.tu_alarm_day_check_v1', pg_catalog.to_regprocedure('flowme_private.tu_alarm_day_check_v1(uuid,jsonb,date,boolean)') is not null)
  ) as req(name, ok)
  where not req.ok;
  if missing is not null then
    raise exception 'NEXT49_PREREQ_MISSING: %', missing;
  end if;
end;
$guard$;


-- ----------------------------------------------------------------------------
-- Helper 1: flowme_private.tu_repeat_next_day_v1(p_owner, p_series, p_from)
-- Returns the earliest scheduled date >= p_from for p_series (respecting rule,
-- start_date, stopped_on, ends.until, ends.count, lunar, nth/5th weekday, and
-- completion-anchored intervals), or NULL if no future scheduled day exists.
-- Delegates final membership & count-cap checks to tu_alarm_day_check_v1.
-- ----------------------------------------------------------------------------
create or replace function flowme_private.tu_repeat_next_day_v1(
  p_owner uuid,
  p_series jsonb,
  p_from date
)
returns date
language plpgsql
stable
strict
security invoker
set search_path = ''
as $next_day$
declare
  rule jsonb := p_series->'rule';
  freq text := rule->>'freq';
  first_day date := (p_series->>'start_date')::date;
  stop_day date := (p_series->>'stopped_on')::date;
  ends_kind text := p_series#>>'{ends,kind}';
  end_day date := (p_series#>>'{ends,date}')::date;
  stride integer := (rule->>'interval')::integer;
  anchor date;
  base_day date;
  scan_from date;
  cand date;
  best date;
  offset_days integer;
  step_days integer;
  steps integer;
  first_month date;
  start_month date;
  months_apart integer;
  months_used integer;
  max_dom integer;
  m_end date;
  saw_feb boolean;
  idx integer;
  m_idx integer;
  y integer;
  y_from integer;
  y_to integer;
  month_num integer;
  chosen_months integer[];
begin
  if p_series->>'deleted_at' is not null or freq is null
     or rule->'period_only' = 'true'::jsonb then
    return null;
  end if;
  scan_from := greatest(p_from, first_day);
  if (stop_day is not null and scan_from >= stop_day)
     or (ends_kind = 'until' and (end_day is null or scan_from > end_day)) then
    return null;
  end if;

  -- Interval rules (daily / weekly / monthly, plan-anchored or completion-anchored)
  if stride is not null then
    base_day := first_day;
    if rule->>'from' is distinct from 'plan' then
      select coalesce(o.done_on, o.day) into anchor
      from flowme_private.tu_occurrences_v1 o
      where o.owner_id = p_owner
        and o.repeat_id = p_series->>'id'
        and o.day >= first_day
        and o.deleted_at is null
        and o.status = 'done'
      order by o.day desc
      limit 1;
      if anchor is not null then
        base_day := case
          when freq = 'monthly' then (anchor + pg_catalog.make_interval(months => stride))::date
          else anchor + stride * (case when freq = 'weekly' then 7 else 1 end)
        end;
      end if;
    end if;
    scan_from := greatest(scan_from, base_day);
    if freq in ('daily', 'weekly') then
      step_days := case when freq = 'weekly' then stride * 7 else stride end;
      offset_days := scan_from - base_day;
      steps := (offset_days + step_days - 1) / step_days;
      cand := base_day + steps * step_days;
      if flowme_private.tu_alarm_day_check_v1(p_owner, p_series, cand, false) then
        return cand;
      end if;
      return null;
    elsif freq = 'monthly' then
      first_month := pg_catalog.date_trunc('month', base_day::timestamp)::date;
      start_month := pg_catalog.date_trunc('month', scan_from::timestamp)::date;
      months_apart := (extract(year from start_month)::integer - extract(year from first_month)::integer) * 12
                      + extract(month from start_month)::integer - extract(month from first_month)::integer;
      months_used := greatest(0, months_apart / stride);
      for m_idx in months_used..(months_used + 2) loop
        max_dom := extract(day from base_day)::integer;
        saw_feb := false;
        for idx in 1..least(m_idx, 4800) loop
          exit when max_dom <= 28;
          m_end := (first_month + pg_catalog.make_interval(months => idx * stride + 1) - interval '1 day')::date;
          max_dom := least(max_dom, extract(day from m_end)::integer);
          saw_feb := saw_feb or extract(month from m_end) = 2;
          exit when ((idx * stride) % 12 = 0 and not saw_feb) or (idx * stride) % 4800 = 0;
        end loop;
        cand := (first_month + pg_catalog.make_interval(months => m_idx * stride))::date + max_dom - 1;
        if cand >= scan_from then
          if flowme_private.tu_alarm_day_check_v1(p_owner, p_series, cand, false) then
            return cand;
          end if;
          return null;
        end if;
      end loop;
      return null;
    end if;
    return null;
  end if;

  -- Daily / weekdays / weekly (non-interval): guaranteed to hit within 7 days if any exist
  if freq in ('daily', 'weekdays', 'weekly') then
    for idx in 0..6 loop
      cand := scan_from + idx;
      if flowme_private.tu_alarm_day_check_v1(p_owner, p_series, cand, false) then
        return cand;
      end if;
    end loop;
    return null;
  end if;

  -- Monthly (non-interval): up to 24 months covers every 5th-weekday gap
  if freq = 'monthly' then
    start_month := pg_catalog.date_trunc('month', scan_from::timestamp)::date;
    for m_idx in 0..24 loop
      cand := flowme_private.tu_alarm_month_day_v1(
        rule,
        (start_month + pg_catalog.make_interval(months => m_idx))::date
      );
      if cand is not null and cand >= scan_from then
        if flowme_private.tu_alarm_day_check_v1(p_owner, p_series, cand, false) then
          return cand;
        end if;
        return null;
      end if;
    end loop;
    return null;
  end if;

  -- Yearly lunar
  if freq = 'yearly' and rule->>'calendar' = 'lunar' then
    y_from := greatest(1890, extract(year from scan_from)::integer - 1);
    y_to := least(2050, extract(year from scan_from)::integer + 2);
    best := null;
    for y in y_from..y_to loop
      cand := flowme_private.tu_alarm_lunar_v1(
        y,
        (rule->>'month')::integer,
        (rule->>'month_day')::integer,
        coalesce(rule->'leap' = 'true'::jsonb, false)
      );
      if cand is not null and cand >= scan_from
         and (best is null or cand < best)
         and flowme_private.tu_alarm_day_check_v1(p_owner, p_series, cand, false) then
        best := cand;
      end if;
    end loop;
    return best;
  end if;

  -- Yearly solar (single month or multi-month array)
  if freq = 'yearly' then
    chosen_months := case
      when rule ? 'months' then array(select value::integer from pg_catalog.jsonb_array_elements_text(rule->'months'))
      else array[(rule->>'month')::integer]
    end;
    y_from := extract(year from scan_from)::integer;
    y_to := least(9999, y_from + 2);
    best := null;
    for y in y_from..y_to loop
      foreach month_num in array chosen_months loop
        if month_num is null or month_num not between 1 and 12 then continue; end if;
        cand := flowme_private.tu_alarm_month_day_v1(rule, pg_catalog.make_date(y, month_num, 1));
        if cand is not null and cand >= scan_from
           and (best is null or cand < best)
           and flowme_private.tu_alarm_day_check_v1(p_owner, p_series, cand, false) then
          best := cand;
        end if;
      end loop;
      exit when best is not null;
    end loop;
    return best;
  end if;

  return null;
exception when data_exception then
  return null;
end;
$next_day$;
revoke all on function flowme_private.tu_repeat_next_day_v1(uuid, jsonb, date)
  from public, anon, authenticated, service_role;


-- ----------------------------------------------------------------------------
-- Helper 2: flowme_private.tu_repeat_remaining_count_v1(p_owner, p_series, p_split_day)
-- Computes remaining occurrence count for a count-limited series when split
-- starting at p_split_day (inclusive). Mirrors tu_alarm_day_check_v1's exact
-- prior_count math across all rule shapes (including 5th weekday, multi-month
-- yearly, lunar, and completion-anchored intervals).
-- ----------------------------------------------------------------------------
create or replace function flowme_private.tu_repeat_remaining_count_v1(
  p_owner uuid,
  p_series jsonb,
  p_split_day date
)
returns integer
language plpgsql
stable
strict
security invoker
set search_path = ''
as $rem_count$
declare
  rule jsonb := p_series->'rule';
  freq text := rule->>'freq';
  first_day date := (p_series->>'start_date')::date;
  cap integer := (p_series#>>'{ends,count}')::integer;
  stride integer := (rule->>'interval')::integer;
  anchor date;
  finished integer := 0;
  prior_count integer := 0;
  offset_days integer;
  week_days integer[];
  idx integer;
  first_month date;
  this_month date;
  months_apart integer;
  months_used integer;
  max_dom integer;
  m_end date;
  saw_feb boolean := false;
  candidate date;
  first_candidate date;
  wd integer;
  first_wd integer;
  span integer;
  chosen_months integer[];
  month_num integer;
  y integer;
  y_from integer;
  y_to integer;
begin
  if p_series#>>'{ends,kind}' is distinct from 'count' or cap is null or cap <= 0 then
    return 0;
  end if;
  if p_split_day <= first_day then
    return cap;
  end if;

  -- Completion-anchored interval: count completions strictly before p_split_day,
  -- advance anchor from the latest of those completions, then count any uncompleted
  -- scheduled occurrences between the new anchor and p_split_day.
  if stride is not null and rule->>'from' is distinct from 'plan' then
    select coalesce(o.done_on, o.day), count(*) over ()
      into anchor, finished
    from flowme_private.tu_occurrences_v1 o
    where o.owner_id = p_owner
      and o.repeat_id = p_series->>'id'
      and o.day >= first_day
      and o.day < p_split_day
      and o.deleted_at is null
      and o.status = 'done'
    order by o.day desc
    limit 1;
    cap := cap - coalesce(finished, 0);
    if cap <= 0 then
      return 0;
    end if;
    if anchor is not null then
      first_day := case
        when freq = 'monthly' then (anchor + pg_catalog.make_interval(months => stride))::date
        else anchor + stride * (case when freq = 'weekly' then 7 else 1 end)
      end;
    end if;
    if p_split_day <= first_day then
      return cap;
    end if;
  end if;

  if freq = 'yearly' and rule->>'calendar' = 'lunar' then
    y_from := greatest(1890, extract(year from first_day)::integer - 1);
    y_to := least(2050, extract(year from p_split_day)::integer);
    for y in y_from..y_to loop
      candidate := flowme_private.tu_alarm_lunar_v1(
        y,
        (rule->>'month')::integer,
        (rule->>'month_day')::integer,
        coalesce(rule->'leap' = 'true'::jsonb, false)
      );
      if candidate >= first_day and candidate < p_split_day then
        prior_count := prior_count + 1;
      end if;
    end loop;
  elsif freq in ('daily', 'weekdays', 'weekly') then
    offset_days := p_split_day - first_day;
    if stride is not null then
      if freq = 'weekly' then stride := stride * 7; end if;
      prior_count := (offset_days + stride - 1) / stride;
    else
      week_days := case
        when freq = 'daily' then array[1,2,3,4,5,6,7]
        when freq = 'weekdays' then array[1,2,3,4,5]
        when rule->'period_only' = 'true'::jsonb then array[1]
        else array(select value::integer from pg_catalog.jsonb_array_elements_text(rule->'weekdays'))
      end;
      if pg_catalog.cardinality(week_days) = 0 then return 0; end if;
      prior_count := (offset_days / 7) * pg_catalog.cardinality(week_days);
      for idx in 0..(offset_days % 7) - 1 loop
        if extract(isodow from first_day + idx)::integer = any(week_days) then
          prior_count := prior_count + 1;
        end if;
      end loop;
    end if;
  else
    first_month := pg_catalog.date_trunc('month', first_day::timestamp)::date;
    this_month := pg_catalog.date_trunc('month', p_split_day::timestamp)::date;
    months_apart := (extract(year from this_month)::integer - extract(year from first_month)::integer) * 12
                    + extract(month from this_month)::integer - extract(month from first_month)::integer;
    if stride is not null then
      months_used := months_apart / stride;
      max_dom := extract(day from first_day)::integer;
      for idx in 1..least(months_used, 4800) loop
        exit when max_dom <= 28;
        m_end := (first_month + pg_catalog.make_interval(months => idx * stride + 1) - interval '1 day')::date;
        max_dom := least(max_dom, extract(day from m_end)::integer);
        saw_feb := saw_feb or extract(month from m_end) = 2;
        exit when ((idx * stride) % 12 = 0 and not saw_feb) or (idx * stride) % 4800 = 0;
      end loop;
      candidate := (first_month + pg_catalog.make_interval(months => months_used * stride))::date + max_dom - 1;
      prior_count := months_used + (candidate < p_split_day)::integer;
    elsif freq = 'yearly' then
      chosen_months := case
        when rule ? 'months' then array(select value::integer from pg_catalog.jsonb_array_elements_text(rule->'months'))
        else array[(rule->>'month')::integer]
      end;
      if pg_catalog.cardinality(chosen_months) = 0 then return 0; end if;
      y_from := extract(year from first_day)::integer;
      y_to := extract(year from p_split_day)::integer;
      foreach month_num in array chosen_months loop
        if month_num is null or month_num not between 1 and 12 then return 0; end if;
        candidate := flowme_private.tu_alarm_month_day_v1(rule, pg_catalog.make_date(y_to, month_num, 1));
        first_candidate := flowme_private.tu_alarm_month_day_v1(rule, pg_catalog.make_date(y_from, month_num, 1));
        span := y_to - y_from + 1
                - (first_candidate < first_day)::integer
                - (candidate >= p_split_day)::integer;
        prior_count := prior_count + greatest(0, span);
      end loop;
    else
      candidate := flowme_private.tu_alarm_month_day_v1(rule, this_month);
      prior_count := months_apart;
      if rule#>>'{nth,week}' = '5' then
        wd := (rule#>>'{nth,weekday}')::integer;
        first_wd := (wd - extract(isodow from first_month)::integer + 7) % 7;
        span := this_month - first_month;
        prior_count := case when span <= first_wd then 0 else 1 + (span - 1 - first_wd) / 7 end - 4 * months_apart;
      end if;
      first_candidate := flowme_private.tu_alarm_month_day_v1(rule, first_month);
      if months_apart > 0 and first_candidate < first_day then
        prior_count := prior_count - 1;
      end if;
      if candidate >= first_day and candidate < p_split_day then
        prior_count := prior_count + 1;
      end if;
    end if;
  end if;

  return greatest(0, cap - prior_count);
exception when data_exception then
  return 0;
end;
$rem_count$;
revoke all on function flowme_private.tu_repeat_remaining_count_v1(uuid, jsonb, date)
  from public, anon, authenticated, service_role;


-- ----------------------------------------------------------------------------
-- RPC 1: flowme_private.tu_repeat_split_scope_v1(request_text, proof)
-- Atomic "이번부터" time split in ONE transaction:
--   1. Ends R1 the day before effective_split_day (leaving < S untouched)
--   2. Starts R2 from effective_split_day with new_time
--   3. Carries over live occurrences >= S (preserving future '이번만' time
--      overrides, done/done_on, skipped, detached), relinking detached tasks'
--      repeat_from, carrying over tu_record_notes_v1, tu_time_blocks_v1, and
--      tu_anchor_series_v1 (when installed), and tombstoning carried R1 rows.
--   4. Idempotent on requestId via tu_ops_v1; stores complete undo receipt.
-- ----------------------------------------------------------------------------
create or replace function flowme_private.tu_repeat_split_scope_v1(
  request_text text,
  proof text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
set row_security = off
as $split_scope$
declare
  actor uuid := auth.uid();
  ws constant text := E'\u0009\u000A\u000B\u000C\u000D\u0020\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF';
  req jsonb;
  req_canonical jsonb;
  signing_key bytea;
  account flowme_private.tu_accounts_v1%rowtype;
  prior flowme_private.tu_ops_v1%rowtype;
  r1 flowme_private.tu_repeats_v1%rowtype;
  r1_json jsonb;
  op_key text;
  req_id text;
  device_id text;
  repeat_id text;
  new_repeat_id text;
  base_seq bigint;
  occ_base_seq bigint;
  req_day date;
  new_time_val time;
  cursor_seq bigint;
  client_at_ms bigint;
  now_ms bigint;
  ts timestamptz;
  mark jsonb;
  current_seq bigint;
  seq_at_start bigint;
  live_repeat_count bigint;
  anchor_extra_count bigint := 0;
  lineage_ids text[];
  day_occ flowme_private.tu_occurrences_v1%rowtype;
  has_day_occ boolean := false;
  day_was_done boolean := false;
  split_day date;
  s_open_time_diff boolean := false;
  new_ends jsonb;
  remaining_count integer;
  r1_before jsonb;
  r1_after_seq bigint;
  r2_after_seq bigint;
  occ_rec record;
  note_rec record;
  blk_rec record;
  anc_rec record;
  occ_has_record boolean;
  occ_prior_ver bigint;
  occ_has_note boolean;
  is_time_only_s boolean;
  carried_time time;
  carried_ext jsonb;
  tombstoned_occs jsonb := '[]'::jsonb;
  created_occs jsonb := '[]'::jsonb;
  relinked_tasks jsonb := '[]'::jsonb;
  carried_notes jsonb := '[]'::jsonb;
  moved_blocks jsonb := '[]'::jsonb;
  updated_anchors jsonb := '[]'::jsonb;
  carried_count integer := 0;
  relinked_count integer := 0;
  carried_notes_count integer := 0;
  task_row flowme_private.tu_tasks_v1%rowtype;
  new_anc_def jsonb;
  new_anc_ext jsonb;
  past_arr jsonb;
  receipt_effect jsonb;
  summary_value jsonb;
  page jsonb;
  reason_name text;
begin
  -- 1. Authenticate & validate session
  if actor is null or flowme_private.live_session_v1() is not true then
    return '{"ok":false,"reason":"unauthenticated"}'::jsonb;
  end if;
  if request_text is null or pg_catalog.octet_length(request_text) > 65536
     or proof is null or proof !~ '^[0-9a-f]{64}$' then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  begin
    req := request_text::jsonb;
  exception when data_exception then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end;

  -- 2. Strict envelope & field validation
  if not flowme_private.tu_keys_internal_v1(
       req,
       array['schema','epoch','deviceId','requestId','repeatId','newRepeatId','baseSeq','day','newTime'],
       array['occBaseSeq','cursor','clientAt']
     )
     or req->>'schema' is distinct from 'flowme-tu-repeat-scope/1'
     or not flowme_private.tu_uint_internal_v1(req->'epoch')
     or (req->'epoch')::numeric < 1
     or not flowme_private.tu_text_internal_v1(req->'deviceId', 1, 64)
     or not flowme_private.tu_text_internal_v1(req->'requestId', 1, 120)
     or req->>'requestId' !~ '^[A-Za-z0-9_-]{1,120}$'
     or not flowme_private.tu_text_internal_v1(req->'repeatId', 1, 160)
     or req->>'repeatId' !~ '^repeat-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or not flowme_private.tu_text_internal_v1(req->'newRepeatId', 1, 160)
     or req->>'newRepeatId' !~ '^repeat-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or req->>'repeatId' = req->>'newRepeatId'
     or not flowme_private.tu_uint_internal_v1(req->'baseSeq')
     or (req ? 'occBaseSeq' and not flowme_private.tu_uint_internal_v1(req->'occBaseSeq'))
     or (req ? 'cursor' and not flowme_private.tu_uint_internal_v1(req->'cursor'))
     or (req ? 'clientAt' and not flowme_private.tu_millis_internal_v1(req->'clientAt'))
     or req->>'day' is null
     or not flowme_private.tu_date_internal_v1(req->'day') then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  if req->'newTime' <> 'null'::jsonb then
    if pg_catalog.jsonb_typeof(req->'newTime') <> 'string'
       or req->>'newTime' !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,6})?)?$' then
      return '{"ok":false,"reason":"invalid"}'::jsonb;
    end if;
    new_time_val := (req->>'newTime')::time;
  else
    new_time_val := null;
  end if;

  -- 3. Verify HMAC-SHA256 command proof
  select k.secret_key into signing_key
  from flowme_private.alpha_command_signing_keys_v1 k
  where k.id;
  if signing_key is null then
    return '{"ok":false,"reason":"unavailable"}'::jsonb;
  end if;
  if proof <> pg_catalog.encode(
       extensions.hmac(
         pg_catalog.convert_to(actor::text || E'\n' || 'flowme-tu-repeat-scope/1' || E'\n' || request_text, 'UTF8'),
         signing_key,
         'sha256'
       ),
       'hex'
     ) then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;

  req_id := req->>'requestId';
  device_id := req->>'deviceId';
  repeat_id := req->>'repeatId';
  new_repeat_id := req->>'newRepeatId';
  base_seq := (req->>'baseSeq')::bigint;
  occ_base_seq := case when req ? 'occBaseSeq' then (req->>'occBaseSeq')::bigint else null end;
  req_day := (req->>'day')::date;
  cursor_seq := case when req ? 'cursor' then (req->>'cursor')::bigint else null end;
  op_key := 'repeat-scope-' || req_id;

  -- Canonical payload for idempotency equality (excludes volatile cursor / clientAt)
  req_canonical := pg_catalog.jsonb_build_object(
    'schema', 'flowme-tu-repeat-scope/1',
    'epoch', (req->'epoch')::bigint,
    'deviceId', device_id,
    'requestId', req_id,
    'repeatId', repeat_id,
    'newRepeatId', new_repeat_id,
    'baseSeq', base_seq,
    'day', req_day::text,
    'newTime', case when new_time_val is null then null else pg_catalog.to_char(new_time_val, 'HH24:MI') end
  );

  -- 4. Lock account row (serializes against tu_apply_v1/v2 & tu_flow_publish_v1/v2)
  select a.* into account
  from flowme_private.tu_accounts_v1 a
  where a.owner_id = actor
  for update;
  if not found or account.state <> 'moved' then
    return '{"ok":false,"reason":"not-enabled"}'::jsonb;
  end if;
  if flowme_private.live_session_v1() is not true then
    return '{"ok":false,"reason":"unauthenticated"}'::jsonb;
  end if;
  if (req->'epoch')::numeric <> account.epoch then
    return '{"ok":false,"reason":"epoch-mismatch"}'::jsonb;
  end if;

  -- 5. Request-ID idempotency replay check
  select o.* into prior
  from flowme_private.tu_ops_v1 o
  where o.owner_id = actor and o.op_id = op_key;
  if found then
    if prior.payload is distinct from req_canonical or prior.epoch <> account.epoch then
      return '{"ok":false,"reason":"idempotency-conflict"}'::jsonb;
    end if;
    summary_value := coalesce(prior.effect->'summary', pg_catalog.jsonb_build_object(
      'result', prior.result,
      'epoch', account.epoch,
      'seq', prior.seq
    )) || pg_catalog.jsonb_build_object('replay', true, 'seq', account.seq);
    if cursor_seq is not null then
      if pg_catalog.to_regprocedure('flowme_private.tu_page_internal_v2(bigint,bigint,integer,boolean)') is not null then
        execute 'select flowme_private.tu_page_internal_v2($1, $2, 500, true)' into page using cursor_seq, account.seq;
      else
        page := flowme_private.tu_page_internal_v1(cursor_seq, account.seq, 500, true);
      end if;
      summary_value := summary_value || pg_catalog.jsonb_build_object(
        'changed', page->'rows',
        'pullNeeded', page->'rows' = 'null'::jsonb,
        'conflicts', page->'conflicts'
      );
    end if;
    return pg_catalog.jsonb_build_object('ok', true, 'value', summary_value);
  end if;

  ts := pg_catalog.now();
  now_ms := pg_catalog.floor(extract(epoch from pg_catalog.clock_timestamp()) * 1000)::bigint;
  client_at_ms := case when req ? 'clientAt' then least((req->'clientAt')::bigint, now_ms) else now_ms end;
  current_seq := account.seq;
  seq_at_start := account.seq;

  -- 6. Subtransaction for atomic split (any TU001 rolls back all writes cleanly)
  begin
    select r.* into r1
    from flowme_private.tu_repeats_v1 r
    where r.owner_id = actor and r.id = repeat_id
    for update;
    if not found or r1.deleted_at is not null then
      raise exception using errcode = 'TU001', message = 'missing';
    end if;
    if r1.rule->'period_only' = 'true'::jsonb then
      raise exception using errcode = 'TU001', message = 'shape';
    end if;
    if r1.seq > base_seq and r1.groups#>>'{change,d}' is distinct from device_id then
      raise exception using errcode = 'TU001', message = 'exists';
    end if;
    if exists (select 1 from flowme_private.tu_repeats_v1 r where r.owner_id = actor and r.id = new_repeat_id) then
      raise exception using errcode = 'TU001', message = 'exists';
    end if;

    -- Quota check (5,000 live repeats + unprojected anchor series)
    select pg_catalog.count(*) into live_repeat_count
    from flowme_private.tu_repeats_v1 r
    where r.owner_id = actor and r.deleted_at is null;
    if pg_catalog.to_regclass('flowme_private.tu_anchor_series_v1') is not null then
      execute 'select pg_catalog.count(*) from flowme_private.tu_anchor_series_v1 s
               where s.owner_id = $1 and s.deleted_at is null and s.projection_id is null'
        into anchor_extra_count using actor;
    end if;
    if live_repeat_count + anchor_extra_count >= 5000 then
      raise exception using errcode = 'TU001', message = 'limit';
    end if;

    if req_day < r1.start_date or (r1.stopped_on is not null and req_day >= r1.stopped_on) then
      raise exception using errcode = 'TU001', message = 'date';
    end if;

    -- Build R1's ancestor lineage (R1 first, then prev_repeat_id chain, cycle-safe)
    with recursive chain(id, pred, depth, trail) as (
      select r1.id, r1.prev_repeat_id, 0, array[r1.id]
      union all
      select p.id, p.prev_repeat_id, c.depth + 1, pg_catalog.array_append(c.trail, p.id)
      from chain c
      join flowme_private.tu_repeats_v1 p
        on p.owner_id = actor and p.id = c.pred
      where c.pred is not null and not (c.pred = any(c.trail))
    )
    select pg_catalog.array_agg(c.id order by c.depth asc) into lineage_ids from chain c;

    r1_json := pg_catalog.jsonb_build_object(
      'id', r1.id,
      'start_date', r1.start_date::text,
      'rule', r1.rule,
      'ends', r1.ends,
      'stopped_on', case when r1.stopped_on is null then null else r1.stopped_on::text end,
      'deleted_at', null
    );

    -- Inspect live occurrence on req_day (preferring R1, then latest ancestor)
    select o.* into day_occ
    from flowme_private.tu_occurrences_v1 o
    where o.owner_id = actor
      and o.day = req_day
      and o.deleted_at is null
      and o.repeat_id = any(lineage_ids)
    order by (o.repeat_id = r1.id) desc, o.seq desc, o.updated_at desc
    limit 1;
    has_day_occ := found;

    -- Determine effective split day S
    if has_day_occ and day_occ.status = 'done' then
      day_was_done := true;
      split_day := flowme_private.tu_repeat_next_day_v1(actor, r1_json, req_day + 1);
      if split_day is null then
        raise exception using errcode = 'TU001', message = 'date';
      end if;
    else
      day_was_done := false;
      if not flowme_private.tu_alarm_day_check_v1(actor, r1_json, req_day, has_day_occ) then
        raise exception using errcode = 'TU001', message = 'date';
      end if;
      if occ_base_seq is not null and has_day_occ and day_occ.status = 'open'
         and day_occ.seq > occ_base_seq
         and day_occ.device_id is distinct from device_id
         and pg_catalog.to_char(day_occ."time", 'HH24:MI') is distinct from pg_catalog.to_char(r1."time", 'HH24:MI') then
        raise exception using errcode = 'TU001', message = 'exists';
      end if;
      split_day := req_day;
    end if;

    -- Final bounds check on S
    if split_day <= date '0001-01-01'
       or (r1.stopped_on is not null and split_day >= r1.stopped_on)
       or (r1.ends->>'kind' = 'until' and split_day > (r1.ends->>'date')::date) then
      raise exception using errcode = 'TU001', message = 'date';
    end if;

    -- No-op detection: series already has new_time_val and split_day has no differing open time override
    if not day_was_done and has_day_occ and day_occ.status = 'open'
       and pg_catalog.to_char(day_occ."time", 'HH24:MI') is distinct from pg_catalog.to_char(new_time_val, 'HH24:MI') then
      s_open_time_diff := true;
    end if;

    if pg_catalog.to_char(r1."time", 'HH24:MI') is not distinct from pg_catalog.to_char(new_time_val, 'HH24:MI')
       and not s_open_time_diff then
      summary_value := pg_catalog.jsonb_build_object(
        'result', 'noop',
        'replay', false,
        'epoch', account.epoch,
        'seq', current_seq,
        'oldRepeatId', r1.id,
        'newRepeatId', null,
        'effectiveSplitDay', split_day::text,
        'dayWasDone', day_was_done,
        'carriedCount', 0,
        'relinkedTasksCount', 0,
        'carriedNotesCount', 0
      );
      insert into flowme_private.tu_ops_v1 (
        owner_id, op_id, cmd_id, batch_id, epoch, seq, device_id, kind, entity_id,
        payload, result, effect, client_at
      ) values (
        actor, op_key, op_key, op_key, account.epoch, current_seq, device_id,
        'repeat.split.scope', r1.id, req_canonical, 'noop',
        pg_catalog.jsonb_build_object('v', 1, 'summary', summary_value),
        pg_catalog.to_timestamp(client_at_ms::double precision / 1000)
      );
      if cursor_seq is not null then
        if pg_catalog.to_regprocedure('flowme_private.tu_page_internal_v2(bigint,bigint,integer,boolean)') is not null then
          execute 'select flowme_private.tu_page_internal_v2($1, $2, 500, true)' into page using cursor_seq, current_seq;
        else
          page := flowme_private.tu_page_internal_v1(cursor_seq, current_seq, 500, true);
        end if;
        summary_value := summary_value || pg_catalog.jsonb_build_object(
          'changed', page->'rows',
          'pullNeeded', page->'rows' = 'null'::jsonb,
          'conflicts', page->'conflicts'
        );
      end if;
      return pg_catalog.jsonb_build_object('ok', true, 'value', summary_value);
    end if;

    -- Compute new_ends for R2
    if r1.ends->>'kind' = 'none' then
      new_ends := '{"kind":"none"}'::jsonb;
    elsif r1.ends->>'kind' = 'until' then
      new_ends := r1.ends;
    elsif r1.ends->>'kind' = 'count' then
      remaining_count := flowme_private.tu_repeat_remaining_count_v1(actor, r1_json, split_day);
      if remaining_count <= 0 then
        raise exception using errcode = 'TU001', message = 'date';
      end if;
      new_ends := pg_catalog.jsonb_build_object('kind', 'count', 'count', remaining_count);
    else
      raise exception using errcode = 'TU001', message = 'shape';
    end if;

    -- Snapshot R1 before mutation
    r1_before := pg_catalog.jsonb_build_object(
      'ends', r1.ends,
      'stopped_on', case when r1.stopped_on is null then null else r1.stopped_on::text end,
      'groups', r1.groups,
      'seq', r1.seq
    );

    -- 7. End R1 the day before split_day
    current_seq := current_seq + 1;
    mark := pg_catalog.jsonb_build_object('s', current_seq, 't', client_at_ms, 'd', device_id);
    update flowme_private.tu_repeats_v1 r
    set ends = pg_catalog.jsonb_build_object('kind', 'until', 'date', (split_day - 1)::text),
        stopped_on = split_day,
        groups = pg_catalog.jsonb_build_object('change', mark),
        seq = current_seq,
        updated_at = ts
    where r.owner_id = actor and r.id = r1.id;
    r1_after_seq := current_seq;

    -- 8. Insert R2 starting from split_day with new_time_val
    current_seq := current_seq + 1;
    mark := pg_catalog.jsonb_build_object('s', current_seq, 't', client_at_ms, 'd', device_id);
    insert into flowme_private.tu_repeats_v1 (
      owner_id, id, folder_id, title, memo, "time", checklist, rule, start_date,
      ends, stopped_on, prev_repeat_id, notify_off, origin, ext, groups,
      delete_batch, goal, own_values, seq, created_at, updated_at, deleted_at
    ) values (
      actor, new_repeat_id, r1.folder_id, r1.title, r1.memo, new_time_val, r1.checklist, r1.rule, split_day,
      new_ends, null, r1.id, r1.notify_off, r1.origin, '{}'::jsonb, pg_catalog.jsonb_build_object('change', mark),
      null, r1.goal, coalesce(r1.own_values, '{}'::jsonb), current_seq, ts, ts, null
    );
    r2_after_seq := current_seq;

    -- 9. Carry over live occurrences dated D >= split_day (winner per day across R1 + ancestors)
    for occ_rec in
      with ranked as (
        select o.*,
               row_number() over (
                 partition by o.day
                 order by (o.repeat_id = r1.id) desc, o.seq desc, o.updated_at desc, o.repeat_id collate pg_catalog."C" desc
               ) as rn
        from flowme_private.tu_occurrences_v1 o
        where o.owner_id = actor
          and o.day >= split_day
          and o.deleted_at is null
          and o.repeat_id = any(lineage_ids)
      )
      select * from ranked order by day asc, rn asc
    loop
      occ_prior_ver := case
        when (occ_rec.ext#>>'{version,row}')::bigint = occ_rec.seq
          then (occ_rec.ext#>>'{version,s}')::bigint
        else occ_rec.seq
      end;

      -- Lower-priority duplicate from legacy split: tombstone only
      if occ_rec.rn > 1 then
        current_seq := current_seq + 1;
        update flowme_private.tu_occurrences_v1 o
        set deleted_at = ts, seq = current_seq, updated_at = ts
        where o.owner_id = actor and o.repeat_id = occ_rec.repeat_id and o.day = occ_rec.day;
        tombstoned_occs := tombstoned_occs || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'repeatId', occ_rec.repeat_id,
            'day', occ_rec.day::text,
            'afterSeq', current_seq,
            'priorVer', occ_prior_ver,
            'before', pg_catalog.to_jsonb(occ_rec) - array['owner_id','rn']
          )
        );
        continue;
      end if;

      occ_has_record := (
        occ_rec.status <> 'open'
        or coalesce(occ_rec.percent, 0) <> 0
        or occ_rec.amount is not null
        or occ_rec.started_at is not null
        or occ_rec.done_kind is not null
        or occ_rec.done_on is not null
        or coalesce(pg_catalog.jsonb_array_length(occ_rec.done_item_ids), 0) > 0
      );

      is_time_only_s := false;
      if occ_rec.day = split_day and not occ_has_record then
        select exists (
          select 1 from flowme_private.tu_record_notes_v1 n
          where n.owner_id = actor and n.target_type = 'repeat'
            and n.target_id = occ_rec.repeat_id and n.day = split_day
            and n.deleted_at is null
        ) into occ_has_note;

        if not occ_has_note
           and coalesce((occ_rec.ext->>'recVer')::bigint, occ_prior_ver) = 0
           and occ_rec.title_snapshot = r1.title
           and nullif(pg_catalog.btrim(occ_rec.memo, ws), '') is not distinct from nullif(pg_catalog.btrim(r1.memo, ws), '')
           and not coalesce(pg_catalog.jsonb_typeof(occ_rec.ext->'own_values') in ('object','array')
                            and occ_rec.ext->'own_values' not in ('{}'::jsonb, '[]'::jsonb), false)
           and not coalesce(occ_rec.ext->'notify_off' = 'true'::jsonb, false) then
          is_time_only_s := true;
        end if;
      end if;

      if is_time_only_s then
        -- Time-only '이번만' on split_day itself: tombstone on source, let R2's virtual round use new_time_val
        current_seq := current_seq + 1;
        update flowme_private.tu_occurrences_v1 o
        set deleted_at = ts, seq = current_seq, updated_at = ts
        where o.owner_id = actor and o.repeat_id = occ_rec.repeat_id and o.day = occ_rec.day;
        tombstoned_occs := tombstoned_occs || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'repeatId', occ_rec.repeat_id,
            'day', occ_rec.day::text,
            'afterSeq', current_seq,
            'priorVer', occ_prior_ver,
            'before', pg_catalog.to_jsonb(occ_rec) - array['owner_id','rn']
          )
        );
      else
        -- Carry over to R2
        if occ_rec.status in ('done', 'skipped', 'detached') then
          carried_time := occ_rec."time";
        elsif occ_rec.day = split_day then
          carried_time := new_time_val;
        elsif pg_catalog.to_char(occ_rec."time", 'HH24:MI') is distinct from pg_catalog.to_char(r1."time", 'HH24:MI') then
          carried_time := occ_rec."time";
        else
          carried_time := new_time_val;
        end if;

        current_seq := current_seq + 1;
        carried_ext := (coalesce(occ_rec.ext, '{}'::jsonb) - 'version')
                       || pg_catalog.jsonb_build_object('recVer', case when occ_has_record then current_seq else 0 end);

        insert into flowme_private.tu_occurrences_v1 (
          owner_id, repeat_id, day, status, percent, "time", title_snapshot, done_on,
          done_item_ids, detached_task_id, memo, amount, started_at, done_kind,
          ext, at_ms, device_id, seq, created_at, updated_at, deleted_at
        ) values (
          actor, new_repeat_id, occ_rec.day, occ_rec.status, occ_rec.percent, carried_time,
          occ_rec.title_snapshot, occ_rec.done_on, occ_rec.done_item_ids, occ_rec.detached_task_id,
          occ_rec.memo, occ_rec.amount, occ_rec.started_at, occ_rec.done_kind,
          carried_ext, occ_rec.at_ms, occ_rec.device_id, current_seq, ts, ts, null
        );
        created_occs := created_occs || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'repeatId', new_repeat_id,
            'day', occ_rec.day::text,
            'afterSeq', current_seq
          )
        );
        carried_count := carried_count + 1;

        -- Tombstone source occurrence row
        current_seq := current_seq + 1;
        update flowme_private.tu_occurrences_v1 o
        set deleted_at = ts, seq = current_seq, updated_at = ts
        where o.owner_id = actor and o.repeat_id = occ_rec.repeat_id and o.day = occ_rec.day;
        tombstoned_occs := tombstoned_occs || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'repeatId', occ_rec.repeat_id,
            'day', occ_rec.day::text,
            'afterSeq', current_seq,
            'priorVer', occ_prior_ver,
            'before', pg_catalog.to_jsonb(occ_rec) - array['owner_id','rn']
          )
        );

        -- Relink detached task's repeat_from to R2 (prevents next42 §4 ghost recurrence)
        if occ_rec.status = 'detached' and occ_rec.detached_task_id is not null then
          select t.* into task_row
          from flowme_private.tu_tasks_v1 t
          where t.owner_id = actor
            and t.id = occ_rec.detached_task_id
            and t.deleted_at is null
            and t.repeat_from = pg_catalog.jsonb_build_object('repeat_id', occ_rec.repeat_id, 'day', occ_rec.day::text)
          for update;
          if found then
            current_seq := current_seq + 1;
            update flowme_private.tu_tasks_v1 t
            set repeat_from = pg_catalog.jsonb_build_object('repeat_id', new_repeat_id, 'day', occ_rec.day::text),
                seq = current_seq,
                updated_at = ts
            where t.owner_id = actor and t.id = task_row.id;
            relinked_tasks := relinked_tasks || pg_catalog.jsonb_build_array(
              pg_catalog.jsonb_build_object(
                'taskId', task_row.id,
                'fromRepeatId', occ_rec.repeat_id,
                'toRepeatId', new_repeat_id,
                'day', occ_rec.day::text,
                'afterSeq', current_seq
              )
            );
            relinked_count := relinked_count + 1;
          end if;
        end if;
      end if;
    end loop;

    -- 10. Carry over live tu_record_notes_v1 dated D >= split_day
    for note_rec in
      with ranked as (
        select n.*,
               row_number() over (
                 partition by n.day
                 order by (n.target_id = r1.id) desc, n.seq desc, n.updated_at desc, n.target_id collate pg_catalog."C" desc
               ) as rn
        from flowme_private.tu_record_notes_v1 n
        where n.owner_id = actor
          and n.target_type = 'repeat'
          and n.target_id = any(lineage_ids)
          and n.day >= split_day
          and n.deleted_at is null
      )
      select * from ranked order by day asc, rn asc
    loop
      if note_rec.rn = 1 then
        current_seq := current_seq + 1;
        insert into flowme_private.tu_record_notes_v1 (
          owner_id, target_type, target_id, day, fields, version,
          at_ms, device_id, seq, created_at, updated_at, deleted_at
        ) values (
          actor, 'repeat', new_repeat_id, note_rec.day, note_rec.fields, note_rec.version,
          note_rec.at_ms, note_rec.device_id, current_seq, ts, ts, null
        );
        carried_notes_count := carried_notes_count + 1;
        -- Source tombstone MUST set fields='{}'::jsonb and version=null (wire invariant)
        current_seq := current_seq + 1;
        update flowme_private.tu_record_notes_v1 n
        set fields = '{}'::jsonb, version = null, deleted_at = ts, seq = current_seq, updated_at = ts
        where n.owner_id = actor and n.target_type = 'repeat'
          and n.target_id = note_rec.target_id and n.day = note_rec.day;
        carried_notes := carried_notes || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'sourceRepeatId', note_rec.target_id,
            'targetRepeatId', new_repeat_id,
            'day', note_rec.day::text,
            'createdAfterSeq', current_seq - 1,
            'tombstoneAfterSeq', current_seq,
            'before', pg_catalog.jsonb_build_object(
              'fields', note_rec.fields,
              'version', note_rec.version,
              'at_ms', note_rec.at_ms,
              'device_id', note_rec.device_id
            )
          )
        );
      else
        current_seq := current_seq + 1;
        update flowme_private.tu_record_notes_v1 n
        set fields = '{}'::jsonb, version = null, deleted_at = ts, seq = current_seq, updated_at = ts
        where n.owner_id = actor and n.target_type = 'repeat'
          and n.target_id = note_rec.target_id and n.day = note_rec.day;
        carried_notes := carried_notes || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'sourceRepeatId', note_rec.target_id,
            'targetRepeatId', null,
            'day', note_rec.day::text,
            'createdAfterSeq', null,
            'tombstoneAfterSeq', current_seq,
            'before', pg_catalog.jsonb_build_object(
              'fields', note_rec.fields,
              'version', note_rec.version,
              'at_ms', note_rec.at_ms,
              'device_id', note_rec.device_id
            )
          )
        );
      end if;
    end loop;

    -- 11. Move any future live repeat-targeted tu_time_blocks_v1
    for blk_rec in
      select b.*
      from flowme_private.tu_time_blocks_v1 b
      where b.owner_id = actor
        and b.target_type = 'repeat'
        and b.target_id = r1.id
        and b.day >= split_day
        and b.deleted_at is null
      order by b.day asc, b.id collate pg_catalog."C" asc
      for update
    loop
      current_seq := current_seq + 1;
      update flowme_private.tu_time_blocks_v1 b
      set target_id = new_repeat_id, seq = current_seq, updated_at = ts
      where b.owner_id = actor and b.id = blk_rec.id;
      moved_blocks := moved_blocks || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'id', blk_rec.id,
          'fromRepeatId', r1.id,
          'toRepeatId', new_repeat_id,
          'afterSeq', current_seq
        )
      );
    end loop;

    -- 12. Update live tu_anchor_series_v1 projection (only when table is installed)
    if pg_catalog.to_regclass('flowme_private.tu_anchor_series_v1') is not null then
      for anc_rec in execute
        'select s.id, s.projection_id, s.definition, s.ext, s.seq
         from flowme_private.tu_anchor_series_v1 s
         where s.owner_id = $1 and s.projection_id = $2 and s.deleted_at is null
         order by s.id collate pg_catalog."C" asc
         for update'
      using actor, r1.id
      loop
        current_seq := current_seq + 1;
        new_anc_def := case
          when new_time_val is null then anc_rec.definition - 'time'
          else pg_catalog.jsonb_set(anc_rec.definition, array['time'], pg_catalog.to_jsonb(pg_catalog.to_char(new_time_val, 'HH24:MI')), true)
        end;
        past_arr := case
          when pg_catalog.jsonb_typeof(anc_rec.ext->'past') = 'array' then anc_rec.ext->'past'
          else '[]'::jsonb
        end;
        if not (past_arr @> pg_catalog.jsonb_build_array(r1.id)) then
          past_arr := past_arr || pg_catalog.jsonb_build_array(r1.id);
        end if;
        new_anc_ext := coalesce(anc_rec.ext, '{}'::jsonb) || pg_catalog.jsonb_build_object('past', past_arr);
        execute
          'update flowme_private.tu_anchor_series_v1 s
           set projection_id = $1, definition = $2, ext = $3, seq = $4, updated_at = $5
           where s.owner_id = $6 and s.id = $7'
        using new_repeat_id, new_anc_def, new_anc_ext, current_seq, ts, actor, anc_rec.id;
        updated_anchors := updated_anchors || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'id', anc_rec.id,
            'afterSeq', current_seq,
            'before', pg_catalog.jsonb_build_object(
              'projection_id', anc_rec.projection_id,
              'definition', anc_rec.definition,
              'ext', anc_rec.ext
            )
          )
        );
      end loop;
    end if;

    -- 13. Advance account cursor & persist structured undo receipt in tu_ops_v1
    update flowme_private.tu_accounts_v1 a
    set seq = current_seq, updated_at = ts
    where a.owner_id = actor;

    summary_value := pg_catalog.jsonb_build_object(
      'result', 'applied',
      'replay', false,
      'epoch', account.epoch,
      'seq', current_seq,
      'oldRepeatId', r1.id,
      'newRepeatId', new_repeat_id,
      'effectiveSplitDay', split_day::text,
      'dayWasDone', day_was_done,
      'carriedCount', carried_count,
      'relinkedTasksCount', relinked_count,
      'carriedNotesCount', carried_notes_count
    );

    receipt_effect := pg_catalog.jsonb_build_object(
      'v', 1,
      'summary', summary_value,
      'old_repeat_id', r1.id,
      'new_repeat_id', new_repeat_id,
      'effective_split_day', split_day::text,
      'r1_before', r1_before,
      'r1_after_seq', r1_after_seq,
      'r2_after_seq', r2_after_seq,
      'created_occurrences', created_occs,
      'tombstoned_occurrences', tombstoned_occs,
      'relinked_tasks', relinked_tasks,
      'carried_notes', carried_notes,
      'moved_blocks', moved_blocks,
      'updated_anchor_series', updated_anchors
    );

    insert into flowme_private.tu_ops_v1 (
      owner_id, op_id, cmd_id, batch_id, epoch, seq, device_id, kind, entity_id,
      payload, result, effect, client_at
    ) values (
      actor, op_key, op_key, op_key, account.epoch, current_seq, device_id,
      'repeat.split.scope', r1.id, req_canonical, 'applied', receipt_effect,
      pg_catalog.to_timestamp(client_at_ms::double precision / 1000)
    );
  exception when sqlstate 'TU001' then
    -- Subtransaction rolled back all writes cleanly; record rejection receipt without bumping seq.
    reason_name := sqlerrm;
    current_seq := seq_at_start;
    summary_value := pg_catalog.jsonb_build_object(
      'result', 'rejected',
      'reason', reason_name,
      'replay', false,
      'epoch', account.epoch,
      'seq', current_seq
    );
    insert into flowme_private.tu_ops_v1 (
      owner_id, op_id, cmd_id, batch_id, epoch, seq, device_id, kind, entity_id,
      payload, result, effect, client_at
    ) values (
      actor, op_key, op_key, op_key, account.epoch, current_seq, device_id,
      'repeat.split.scope', repeat_id, req_canonical, 'rejected',
      pg_catalog.jsonb_build_object('v', 1, 'reason', reason_name, 'summary', summary_value),
      pg_catalog.to_timestamp(client_at_ms::double precision / 1000)
    )
    on conflict (owner_id, op_id) do nothing;
    return pg_catalog.jsonb_build_object('ok', true, 'value', summary_value);
  end;

  -- 14. Attach incremental delta page when cursor was supplied
  if cursor_seq is not null then
    if pg_catalog.to_regprocedure('flowme_private.tu_page_internal_v2(bigint,bigint,integer,boolean)') is not null then
      execute 'select flowme_private.tu_page_internal_v2($1, $2, 500, true)' into page using cursor_seq, current_seq;
    else
      page := flowme_private.tu_page_internal_v1(cursor_seq, current_seq, 500, true);
    end if;
    summary_value := summary_value || pg_catalog.jsonb_build_object(
      'changed', page->'rows',
      'pullNeeded', page->'rows' = 'null'::jsonb,
      'conflicts', page->'conflicts'
    );
  end if;

  return pg_catalog.jsonb_build_object('ok', true, 'value', summary_value);
exception when others then
  raise log 'flowme tu_repeat_split_scope SQLSTATE %', sqlstate;
  return '{"ok":false,"reason":"unavailable"}'::jsonb;
end;
$split_scope$;


-- ----------------------------------------------------------------------------
-- RPC 2: flowme_private.tu_repeat_split_scope_undo_v1(request_text, proof)
-- Atomic undo for a prior tu_repeat_split_scope_v1 call:
--   - Verifies session, HMAC proof, account lock, epoch, requestId idempotency
--   - Checks tu_undo_floor_v1() and all-or-nothing staleness across R1, R2,
--     occurrences, record notes, time blocks, and anchor series (returns
--     'kept-other' touching zero rows if anything changed since the split)
--   - Restores R1, tombstoned occurrences (with exact prior ext.version/recVer),
--     detached task repeat_from links, record notes, time blocks, and anchor
--     series; soft-deletes R2 and its carried rows in one transaction.
-- ----------------------------------------------------------------------------
create or replace function flowme_private.tu_repeat_split_scope_undo_v1(
  request_text text,
  proof text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
set row_security = off
as $split_undo$
declare
  actor uuid := auth.uid();
  req jsonb;
  req_canonical jsonb;
  signing_key bytea;
  account flowme_private.tu_accounts_v1%rowtype;
  prior flowme_private.tu_ops_v1%rowtype;
  orig flowme_private.tu_ops_v1%rowtype;
  eff jsonb;
  op_key text;
  orig_op_key text;
  req_id text;
  undo_req_id text;
  device_id text;
  cursor_seq bigint;
  client_at_ms bigint;
  now_ms bigint;
  ts timestamptz;
  current_seq bigint;
  undo_floor timestamptz;
  r1_id text;
  r2_id text;
  r1_after_seq bigint;
  r2_after_seq bigint;
  r1_curr_seq bigint;
  r2_curr_seq bigint;
  item jsonb;
  before_row jsonb;
  restored_ext jsonb;
  prior_ver bigint;
  live_extra_count bigint;
  expected_count integer;
  actual_seq bigint;
  stale boolean := false;
  summary_value jsonb;
  page jsonb;
begin
  -- 1. Authenticate & validate session
  if actor is null or flowme_private.live_session_v1() is not true then
    return '{"ok":false,"reason":"unauthenticated"}'::jsonb;
  end if;
  if request_text is null or pg_catalog.octet_length(request_text) > 65536
     or proof is null or proof !~ '^[0-9a-f]{64}$' then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;
  begin
    req := request_text::jsonb;
  exception when data_exception then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end;

  -- 2. Strict envelope & field validation
  if not flowme_private.tu_keys_internal_v1(
       req,
       array['schema','epoch','deviceId','requestId','undoRequestId'],
       array['cursor','clientAt']
     )
     or req->>'schema' is distinct from 'flowme-tu-repeat-scope-undo/1'
     or not flowme_private.tu_uint_internal_v1(req->'epoch')
     or (req->'epoch')::numeric < 1
     or not flowme_private.tu_text_internal_v1(req->'deviceId', 1, 64)
     or not flowme_private.tu_text_internal_v1(req->'requestId', 1, 120)
     or req->>'requestId' !~ '^[A-Za-z0-9_-]{1,120}$'
     or not flowme_private.tu_text_internal_v1(req->'undoRequestId', 1, 120)
     or req->>'undoRequestId' !~ '^[A-Za-z0-9_-]{1,120}$'
     or (req ? 'cursor' and not flowme_private.tu_uint_internal_v1(req->'cursor'))
     or (req ? 'clientAt' and not flowme_private.tu_millis_internal_v1(req->'clientAt')) then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;

  -- 3. Verify HMAC-SHA256 command proof
  select k.secret_key into signing_key
  from flowme_private.alpha_command_signing_keys_v1 k
  where k.id;
  if signing_key is null then
    return '{"ok":false,"reason":"unavailable"}'::jsonb;
  end if;
  if proof <> pg_catalog.encode(
       extensions.hmac(
         pg_catalog.convert_to(actor::text || E'\n' || 'flowme-tu-repeat-scope-undo/1' || E'\n' || request_text, 'UTF8'),
         signing_key,
         'sha256'
       ),
       'hex'
     ) then
    return '{"ok":false,"reason":"invalid"}'::jsonb;
  end if;

  req_id := req->>'requestId';
  undo_req_id := req->>'undoRequestId';
  device_id := req->>'deviceId';
  cursor_seq := case when req ? 'cursor' then (req->>'cursor')::bigint else null end;
  op_key := 'repeat-scope-undo-' || req_id;
  orig_op_key := 'repeat-scope-' || undo_req_id;

  req_canonical := pg_catalog.jsonb_build_object(
    'schema', 'flowme-tu-repeat-scope-undo/1',
    'epoch', (req->'epoch')::bigint,
    'deviceId', device_id,
    'requestId', req_id,
    'undoRequestId', undo_req_id
  );

  -- 4. Lock account row
  select a.* into account
  from flowme_private.tu_accounts_v1 a
  where a.owner_id = actor
  for update;
  if not found or account.state <> 'moved' then
    return '{"ok":false,"reason":"not-enabled"}'::jsonb;
  end if;
  if flowme_private.live_session_v1() is not true then
    return '{"ok":false,"reason":"unauthenticated"}'::jsonb;
  end if;
  if (req->'epoch')::numeric <> account.epoch then
    return '{"ok":false,"reason":"epoch-mismatch"}'::jsonb;
  end if;

  -- 5. Request-ID idempotency replay check
  select o.* into prior
  from flowme_private.tu_ops_v1 o
  where o.owner_id = actor and o.op_id = op_key;
  if found then
    if prior.payload is distinct from req_canonical or prior.epoch <> account.epoch then
      return '{"ok":false,"reason":"idempotency-conflict"}'::jsonb;
    end if;
    summary_value := coalesce(prior.effect->'summary', pg_catalog.jsonb_build_object(
      'result', prior.result,
      'epoch', account.epoch,
      'seq', prior.seq
    )) || pg_catalog.jsonb_build_object('replay', true, 'seq', account.seq);
    if cursor_seq is not null then
      if pg_catalog.to_regprocedure('flowme_private.tu_page_internal_v2(bigint,bigint,integer,boolean)') is not null then
        execute 'select flowme_private.tu_page_internal_v2($1, $2, 500, true)' into page using cursor_seq, account.seq;
      else
        page := flowme_private.tu_page_internal_v1(cursor_seq, account.seq, 500, true);
      end if;
      summary_value := summary_value || pg_catalog.jsonb_build_object(
        'changed', page->'rows',
        'pullNeeded', page->'rows' = 'null'::jsonb,
        'conflicts', page->'conflicts'
      );
    end if;
    return pg_catalog.jsonb_build_object('ok', true, 'value', summary_value);
  end if;

  ts := pg_catalog.now();
  now_ms := pg_catalog.floor(extract(epoch from pg_catalog.clock_timestamp()) * 1000)::bigint;
  client_at_ms := case when req ? 'clientAt' then least((req->'clientAt')::bigint, now_ms) else now_ms end;
  current_seq := account.seq;

  -- 6. Look up original split receipt
  select o.* into orig
  from flowme_private.tu_ops_v1 o
  where o.owner_id = actor
    and o.op_id = orig_op_key
    and o.kind = 'repeat.split.scope'
    and o.device_id = device_id
    and o.epoch = account.epoch
    and o.result = 'applied'
    and not (o.effect ? 'undone_by')
  for update;
  if not found then
    summary_value := pg_catalog.jsonb_build_object(
      'result', 'rejected',
      'reason', 'undo-missing',
      'replay', false,
      'epoch', account.epoch,
      'seq', current_seq
    );
    insert into flowme_private.tu_ops_v1 (
      owner_id, op_id, cmd_id, batch_id, epoch, seq, device_id, kind, entity_id,
      payload, result, effect, client_at
    ) values (
      actor, op_key, op_key, op_key, account.epoch, current_seq, device_id,
      'repeat.split.scope.undo', orig_op_key, req_canonical, 'rejected',
      pg_catalog.jsonb_build_object('v', 1, 'reason', 'undo-missing', 'summary', summary_value),
      pg_catalog.to_timestamp(client_at_ms::double precision / 1000)
    );
    return pg_catalog.jsonb_build_object('ok', true, 'value', summary_value);
  end if;

  eff := orig.effect;
  r1_id := eff->>'old_repeat_id';
  r2_id := eff->>'new_repeat_id';
  r1_after_seq := (eff->>'r1_after_seq')::bigint;
  r2_after_seq := (eff->>'r2_after_seq')::bigint;

  -- 7. Check global undo floor (when installed)
  if pg_catalog.to_regprocedure('flowme_private.tu_undo_floor_v1()') is not null then
    execute 'select flowme_private.tu_undo_floor_v1()' into undo_floor;
    if undo_floor is not null and orig.server_at < undo_floor then
      stale := true;
    end if;
  end if;

  -- 8. All-or-nothing staleness check across every affected row
  if not stale then
    select r.seq into r1_curr_seq from flowme_private.tu_repeats_v1 r where r.owner_id = actor and r.id = r1_id for update;
    if not found or r1_curr_seq is distinct from r1_after_seq then stale := true; end if;
  end if;

  if not stale then
    select r.seq into r2_curr_seq from flowme_private.tu_repeats_v1 r where r.owner_id = actor and r.id = r2_id for update;
    if not found or r2_curr_seq is distinct from r2_after_seq then stale := true; end if;
  end if;

  if not stale then
    expected_count := pg_catalog.jsonb_array_length(coalesce(eff->'created_occurrences', '[]'::jsonb));
    select pg_catalog.count(*) into live_extra_count
    from flowme_private.tu_occurrences_v1 o
    where o.owner_id = actor and o.repeat_id = r2_id and o.deleted_at is null;
    if live_extra_count <> expected_count then stale := true; end if;
  end if;

  if not stale then
    for item in select value from pg_catalog.jsonb_array_elements(coalesce(eff->'created_occurrences', '[]'::jsonb)) loop
      select o.seq into actual_seq
      from flowme_private.tu_occurrences_v1 o
      where o.owner_id = actor and o.repeat_id = item->>'repeatId' and o.day = (item->>'day')::date
      for update;
      if not found or actual_seq is distinct from (item->>'afterSeq')::bigint then
        stale := true; exit;
      end if;
    end loop;
  end if;

  if not stale then
    for item in select value from pg_catalog.jsonb_array_elements(coalesce(eff->'tombstoned_occurrences', '[]'::jsonb)) loop
      select o.seq into actual_seq
      from flowme_private.tu_occurrences_v1 o
      where o.owner_id = actor and o.repeat_id = item->>'repeatId' and o.day = (item->>'day')::date
      for update;
      if not found or actual_seq is distinct from (item->>'afterSeq')::bigint then
        stale := true; exit;
      end if;
    end loop;
  end if;

  if not stale then
    select pg_catalog.count(*) into live_extra_count
    from flowme_private.tu_record_notes_v1 n
    where n.owner_id = actor and n.target_type = 'repeat' and n.target_id = r2_id and n.deleted_at is null;
    select pg_catalog.count(*) into expected_count
    from pg_catalog.jsonb_array_elements(coalesce(eff->'carried_notes', '[]'::jsonb)) e
    where e->>'targetRepeatId' = r2_id;
    if live_extra_count <> expected_count then stale := true; end if;
  end if;

  if not stale then
    for item in select value from pg_catalog.jsonb_array_elements(coalesce(eff->'carried_notes', '[]'::jsonb)) loop
      if item->>'targetRepeatId' is not null then
        select n.seq into actual_seq
        from flowme_private.tu_record_notes_v1 n
        where n.owner_id = actor and n.target_type = 'repeat'
          and n.target_id = item->>'targetRepeatId' and n.day = (item->>'day')::date
        for update;
        if not found or actual_seq is distinct from (item->>'createdAfterSeq')::bigint then
          stale := true; exit;
        end if;
      end if;
      select n.seq into actual_seq
      from flowme_private.tu_record_notes_v1 n
      where n.owner_id = actor and n.target_type = 'repeat'
        and n.target_id = item->>'sourceRepeatId' and n.day = (item->>'day')::date
      for update;
      if not found or actual_seq is distinct from (item->>'tombstoneAfterSeq')::bigint then
        stale := true; exit;
      end if;
    end loop;
  end if;

  if not stale then
    select pg_catalog.count(*) into live_extra_count
    from flowme_private.tu_time_blocks_v1 b
    where b.owner_id = actor and b.target_type = 'repeat' and b.target_id = r2_id and b.deleted_at is null;
    expected_count := pg_catalog.jsonb_array_length(coalesce(eff->'moved_blocks', '[]'::jsonb));
    if live_extra_count <> expected_count then stale := true; end if;
  end if;

  if not stale then
    for item in select value from pg_catalog.jsonb_array_elements(coalesce(eff->'moved_blocks', '[]'::jsonb)) loop
      select b.seq into actual_seq
      from flowme_private.tu_time_blocks_v1 b
      where b.owner_id = actor and b.id = item->>'id'
      for update;
      if not found or actual_seq is distinct from (item->>'afterSeq')::bigint then
        stale := true; exit;
      end if;
    end loop;
  end if;

  if not stale and pg_catalog.jsonb_array_length(coalesce(eff->'updated_anchor_series', '[]'::jsonb)) > 0 then
    if pg_catalog.to_regclass('flowme_private.tu_anchor_series_v1') is null then
      stale := true;
    else
      for item in select value from pg_catalog.jsonb_array_elements(eff->'updated_anchor_series') loop
        execute 'select s.seq from flowme_private.tu_anchor_series_v1 s where s.owner_id = $1 and s.id = $2 for update'
          into actual_seq using actor, item->>'id';
        if actual_seq is distinct from (item->>'afterSeq')::bigint then
          stale := true; exit;
        end if;
      end loop;
    end if;
  end if;

  -- If stale, leave every entity row untouched and return kept-other
  if stale then
    summary_value := pg_catalog.jsonb_build_object(
      'result', 'kept-other',
      'replay', false,
      'epoch', account.epoch,
      'seq', current_seq,
      'restoredRepeatId', null,
      'removedRepeatId', null
    );
    insert into flowme_private.tu_ops_v1 (
      owner_id, op_id, cmd_id, batch_id, epoch, seq, device_id, kind, entity_id,
      payload, result, effect, client_at
    ) values (
      actor, op_key, op_key, op_key, account.epoch, current_seq, device_id,
      'repeat.split.scope.undo', r1_id, req_canonical, 'kept-other',
      pg_catalog.jsonb_build_object('v', 1, 'undoOf', orig_op_key, 'summary', summary_value),
      pg_catalog.to_timestamp(client_at_ms::double precision / 1000)
    );
    if cursor_seq is not null then
      if pg_catalog.to_regprocedure('flowme_private.tu_page_internal_v2(bigint,bigint,integer,boolean)') is not null then
        execute 'select flowme_private.tu_page_internal_v2($1, $2, 500, true)' into page using cursor_seq, current_seq;
      else
        page := flowme_private.tu_page_internal_v1(cursor_seq, current_seq, 500, true);
      end if;
      summary_value := summary_value || pg_catalog.jsonb_build_object(
        'changed', page->'rows',
        'pullNeeded', page->'rows' = 'null'::jsonb,
        'conflicts', page->'conflicts'
      );
    end if;
    return pg_catalog.jsonb_build_object('ok', true, 'value', summary_value);
  end if;

  -- 9. Atomic restoration
  -- 9a. Soft-delete R2
  current_seq := current_seq + 1;
  update flowme_private.tu_repeats_v1 r
  set deleted_at = ts, seq = current_seq, updated_at = ts
  where r.owner_id = actor and r.id = r2_id;

  -- 9b. Soft-delete carried occurrences on R2
  for item in select value from pg_catalog.jsonb_array_elements(coalesce(eff->'created_occurrences', '[]'::jsonb)) loop
    current_seq := current_seq + 1;
    update flowme_private.tu_occurrences_v1 o
    set deleted_at = ts, seq = current_seq, updated_at = ts
    where o.owner_id = actor and o.repeat_id = item->>'repeatId' and o.day = (item->>'day')::date;
  end loop;

  -- 9c. Restore tombstoned source occurrences (preserving exact prior recVer & version via ext.version)
  for item in select value from pg_catalog.jsonb_array_elements(coalesce(eff->'tombstoned_occurrences', '[]'::jsonb)) loop
    current_seq := current_seq + 1;
    before_row := item->'before';
    prior_ver := (item->>'priorVer')::bigint;
    restored_ext := (coalesce(nullif(before_row->'ext', 'null'::jsonb), '{}'::jsonb) - 'version')
                    || pg_catalog.jsonb_build_object('version', pg_catalog.jsonb_build_object('s', prior_ver, 'row', current_seq));
    update flowme_private.tu_occurrences_v1 o
    set status = before_row->>'status',
        percent = (before_row->>'percent')::integer,
        "time" = case when before_row->>'time' is null then null else (before_row->>'time')::time end,
        title_snapshot = before_row->>'title_snapshot',
        done_on = case when before_row->>'done_on' is null then null else (before_row->>'done_on')::date end,
        done_item_ids = coalesce(nullif(before_row->'done_item_ids', 'null'::jsonb), '[]'::jsonb),
        detached_task_id = before_row->>'detached_task_id',
        memo = before_row->>'memo',
        amount = case when before_row->>'amount' is null then null else (before_row->>'amount')::numeric end,
        started_at = case when before_row->>'started_at' is null then null else (before_row->>'started_at')::timestamptz end,
        done_kind = before_row->>'done_kind',
        ext = restored_ext,
        at_ms = (before_row->>'at_ms')::bigint,
        device_id = before_row->>'device_id',
        deleted_at = null,
        seq = current_seq,
        updated_at = ts
    where o.owner_id = actor
      and o.repeat_id = item->>'repeatId'
      and o.day = (item->>'day')::date;
  end loop;

  -- 9d. Restore detached task repeat_from links (only if still pointing at R2)
  for item in select value from pg_catalog.jsonb_array_elements(coalesce(eff->'relinked_tasks', '[]'::jsonb)) loop
    update flowme_private.tu_tasks_v1 t
    set repeat_from = pg_catalog.jsonb_build_object('repeat_id', item->>'fromRepeatId', 'day', item->>'day'),
        seq = current_seq + 1,
        updated_at = ts
    where t.owner_id = actor
      and t.id = item->>'taskId'
      and t.deleted_at is null
      and t.repeat_from = pg_catalog.jsonb_build_object('repeat_id', item->>'toRepeatId', 'day', item->>'day');
    if found then
      current_seq := current_seq + 1;
    end if;
  end loop;

  -- 9e. Restore carried record notes (tombstone R2 note keeping wire invariant, restore source note)
  for item in select value from pg_catalog.jsonb_array_elements(coalesce(eff->'carried_notes', '[]'::jsonb)) loop
    if item->>'targetRepeatId' is not null then
      current_seq := current_seq + 1;
      update flowme_private.tu_record_notes_v1 n
      set fields = '{}'::jsonb, version = null, deleted_at = ts, seq = current_seq, updated_at = ts
      where n.owner_id = actor and n.target_type = 'repeat'
        and n.target_id = item->>'targetRepeatId' and n.day = (item->>'day')::date;
    end if;
    before_row := item->'before';
    current_seq := current_seq + 1;
    update flowme_private.tu_record_notes_v1 n
    set fields = before_row->'fields',
        version = before_row->>'version',
        at_ms = (before_row->>'at_ms')::bigint,
        device_id = before_row->>'device_id',
        deleted_at = null,
        seq = current_seq,
        updated_at = ts
    where n.owner_id = actor and n.target_type = 'repeat'
      and n.target_id = item->>'sourceRepeatId' and n.day = (item->>'day')::date;
  end loop;

  -- 9f. Restore moved time blocks
  for item in select value from pg_catalog.jsonb_array_elements(coalesce(eff->'moved_blocks', '[]'::jsonb)) loop
    current_seq := current_seq + 1;
    update flowme_private.tu_time_blocks_v1 b
    set target_id = item->>'fromRepeatId', seq = current_seq, updated_at = ts
    where b.owner_id = actor and b.id = item->>'id';
  end loop;

  -- 9g. Restore updated anchor series
  if pg_catalog.jsonb_array_length(coalesce(eff->'updated_anchor_series', '[]'::jsonb)) > 0 then
    for item in select value from pg_catalog.jsonb_array_elements(eff->'updated_anchor_series') loop
      before_row := item->'before';
      current_seq := current_seq + 1;
      execute
        'update flowme_private.tu_anchor_series_v1 s
         set projection_id = $1, definition = $2, ext = $3, seq = $4, updated_at = $5
         where s.owner_id = $6 and s.id = $7'
      using before_row->>'projection_id', before_row->'definition', before_row->'ext',
            current_seq, ts, actor, item->>'id';
    end loop;
  end if;

  -- 9h. Restore R1 ends, stopped_on, groups
  before_row := eff->'r1_before';
  current_seq := current_seq + 1;
  update flowme_private.tu_repeats_v1 r
  set ends = before_row->'ends',
      stopped_on = case when before_row->>'stopped_on' is null then null else (before_row->>'stopped_on')::date end,
      groups = before_row->'groups',
      seq = current_seq,
      updated_at = ts
  where r.owner_id = actor and r.id = r1_id;

  -- 9i. Mark original op as undone, advance account cursor, write undo receipt
  update flowme_private.tu_ops_v1 o
  set effect = o.effect || pg_catalog.jsonb_build_object('undone_by', op_key)
  where o.owner_id = actor and o.op_id = orig_op_key;

  update flowme_private.tu_accounts_v1 a
  set seq = current_seq, updated_at = ts
  where a.owner_id = actor;

  summary_value := pg_catalog.jsonb_build_object(
    'result', 'applied',
    'replay', false,
    'epoch', account.epoch,
    'seq', current_seq,
    'restoredRepeatId', r1_id,
    'removedRepeatId', r2_id
  );

  insert into flowme_private.tu_ops_v1 (
    owner_id, op_id, cmd_id, batch_id, epoch, seq, device_id, kind, entity_id,
    payload, result, effect, client_at
  ) values (
    actor, op_key, op_key, op_key, account.epoch, current_seq, device_id,
    'repeat.split.scope.undo', r1_id, req_canonical, 'applied',
    pg_catalog.jsonb_build_object('v', 1, 'undoOf', orig_op_key, 'summary', summary_value),
    pg_catalog.to_timestamp(client_at_ms::double precision / 1000)
  );

  if cursor_seq is not null then
    if pg_catalog.to_regprocedure('flowme_private.tu_page_internal_v2(bigint,bigint,integer,boolean)') is not null then
      execute 'select flowme_private.tu_page_internal_v2($1, $2, 500, true)' into page using cursor_seq, current_seq;
    else
      page := flowme_private.tu_page_internal_v1(cursor_seq, current_seq, 500, true);
    end if;
    summary_value := summary_value || pg_catalog.jsonb_build_object(
      'changed', page->'rows',
      'pullNeeded', page->'rows' = 'null'::jsonb,
      'conflicts', page->'conflicts'
    );
  end if;

  return pg_catalog.jsonb_build_object('ok', true, 'value', summary_value);
exception when others then
  raise log 'flowme tu_repeat_split_scope_undo SQLSTATE %', sqlstate;
  return '{"ok":false,"reason":"unavailable"}'::jsonb;
end;
$split_undo$;


-- ----------------------------------------------------------------------------
-- Grants on private RPCs + Public thin PostgREST wrappers
-- ----------------------------------------------------------------------------
revoke all on function flowme_private.tu_repeat_split_scope_v1(text, text)
  from public, anon, authenticated, service_role;
revoke all on function flowme_private.tu_repeat_split_scope_undo_v1(text, text)
  from public, anon, authenticated, service_role;
grant execute on function flowme_private.tu_repeat_split_scope_v1(text, text)
  to authenticated;
grant execute on function flowme_private.tu_repeat_split_scope_undo_v1(text, text)
  to authenticated;

create or replace function public.flowme_tu_repeat_split_scope_v1(
  request_text text,
  proof text
)
returns jsonb
language sql
volatile
security invoker
set search_path = ''
as $$
  select flowme_private.tu_repeat_split_scope_v1(request_text, proof);
$$;

create or replace function public.flowme_tu_repeat_split_scope_undo_v1(
  request_text text,
  proof text
)
returns jsonb
language sql
volatile
security invoker
set search_path = ''
as $$
  select flowme_private.tu_repeat_split_scope_undo_v1(request_text, proof);
$$;

revoke all on function public.flowme_tu_repeat_split_scope_v1(text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.flowme_tu_repeat_split_scope_undo_v1(text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.flowme_tu_repeat_split_scope_v1(text, text)
  to authenticated;
grant execute on function public.flowme_tu_repeat_split_scope_undo_v1(text, text)
  to authenticated;

notify pgrst, 'reload schema';
commit;


-- ============================================================================
-- SECTION 3: POST-CHECK QUERIES (Run READ-ONLY after applying Section 2)
-- ============================================================================
/*
-- 3A. Verify all 6 functions exist with exact security & search_path settings
select n.nspname as schema_name,
       p.proname as function_name,
       pg_catalog.pg_get_function_identity_arguments(p.oid) as args,
       p.prosecdef as security_definer,
       p.proconfig as config_settings
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where (n.nspname = 'flowme_private' and p.proname in (
         'tu_repeat_next_day_v1',
         'tu_repeat_remaining_count_v1',
         'tu_repeat_split_scope_v1',
         'tu_repeat_split_scope_undo_v1'
       ))
   or (n.nspname = 'public' and p.proname in (
         'flowme_tu_repeat_split_scope_v1',
         'flowme_tu_repeat_split_scope_undo_v1'
       ))
order by n.nspname, p.proname;
-- Expected:
--   flowme_private.tu_repeat_next_day_v1           | prosecdef=false | {search_path=""}
--   flowme_private.tu_repeat_remaining_count_v1    | prosecdef=false | {search_path=""}
--   flowme_private.tu_repeat_split_scope_v1        | prosecdef=true  | {search_path="",row_security=off}
--   flowme_private.tu_repeat_split_scope_undo_v1   | prosecdef=true  | {search_path="",row_security=off}
--   public.flowme_tu_repeat_split_scope_v1         | prosecdef=false | {search_path=""}
--   public.flowme_tu_repeat_split_scope_undo_v1    | prosecdef=false | {search_path=""}

-- 3B. Verify EXECUTE privileges (helpers revoked from all; RPCs granted ONLY to authenticated)
select f.sig,
       pg_catalog.has_function_privilege('public', f.sig, 'EXECUTE') as pub_exec,
       pg_catalog.has_function_privilege('anon', f.sig, 'EXECUTE') as anon_exec,
       pg_catalog.has_function_privilege('authenticated', f.sig, 'EXECUTE') as auth_exec,
       pg_catalog.has_function_privilege('service_role', f.sig, 'EXECUTE') as svc_exec
from (values
  ('flowme_private.tu_repeat_next_day_v1(uuid,jsonb,date)'),
  ('flowme_private.tu_repeat_remaining_count_v1(uuid,jsonb,date)'),
  ('flowme_private.tu_repeat_split_scope_v1(text,text)'),
  ('flowme_private.tu_repeat_split_scope_undo_v1(text,text)'),
  ('public.flowme_tu_repeat_split_scope_v1(text,text)'),
  ('public.flowme_tu_repeat_split_scope_undo_v1(text,text)')
) as f(sig)
order by f.sig;
-- Expected:
--   helpers: pub=false, anon=false, auth=false, svc=false
--   RPCs:    pub=false, anon=false, auth=true,  svc=false

-- 3C. Sanity smoke check on unauthenticated call (must return {"ok":false,"reason":"unauthenticated"})
select public.flowme_tu_repeat_split_scope_v1('{}', repeat('0', 64)) as unauth_split,
       public.flowme_tu_repeat_split_scope_undo_v1('{}', repeat('0', 64)) as unauth_undo;
*/


-- ============================================================================
-- SECTION 4: ROLLBACK SCRIPT
-- ============================================================================
-- Drops ONLY the 6 new functions created in Section 2.
-- Existing functions, tables, and rows created by prior calls remain intact and
-- continue syncing normally via tu_pull_v1 / tu_pull_v2.
/*
begin;
set local search_path = pg_catalog;
set local lock_timeout = '2s';

drop function if exists public.flowme_tu_repeat_split_scope_undo_v1(text, text);
drop function if exists public.flowme_tu_repeat_split_scope_v1(text, text);
drop function if exists flowme_private.tu_repeat_split_scope_undo_v1(text, text);
drop function if exists flowme_private.tu_repeat_split_scope_v1(text, text);
drop function if exists flowme_private.tu_repeat_remaining_count_v1(uuid, jsonb, date);
drop function if exists flowme_private.tu_repeat_next_day_v1(uuid, jsonb, date);

notify pgrst, 'reload schema';
commit;
*/
