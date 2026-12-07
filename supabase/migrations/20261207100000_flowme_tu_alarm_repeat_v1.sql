-- FlowMe 시각 알림 1단계 (N1 아침 시각 + N2 시작 전, 12/7 승인). 01: 회차 날짜·음력·회차 소유자 조회 (쓰기 경로 변경 없음).
-- 출처: Codex 설계 초안 sql-drafts/alarm-n1n2 (설계 codex-alarm-n1n2-design-20261207-0046). 적용·예약 전환은 운영자(총괄)가 한다.
-- Reviewed-source design draft. DB, Edge and cron NOT_RUN. No job or public RPC in this file.
-- Apply only to the approved database, after the accompanying precheck and backup.
-- Existing populations and writers are left to the companion writer and dispatch migrations.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '2s';

-- r4 원칙 9 (Codex r3 새 위험 4): 다시 설치. 90 2부는 아래 네 판정 함수와 두 색인을 남긴다(02의 쓰기 함수가 쓴다). 그것들이
-- 있으면 이 파일의 본문과 같아야 하고(지문), 그때는 같은 것을 그 자리에 다시 만든다(create or replace, if not exists).
-- 일부만 있거나 본문이 다르거나 회차 조회(90이 지운다)가 남아 있으면 멈춘다. 처음 설치에는 아무것도 없다.
do $reinstall$
declare present integer; same integer;
  ix_count integer := (to_regclass('flowme_private.tu_alarm_occ_day_ix_v1') is not null)::integer
                    + (to_regclass('flowme_private.tu_alarm_round_done_ix_v1') is not null)::integer;
begin
  select count(p.oid), count(*) filter (where md5(replace(p.prosrc,chr(13),''))=k.digest) into present, same
  from (values
      ('flowme_private.tu_alarm_lunar_v1(integer,integer,integer,boolean)','34a561015dceb8bbd6ba551288f1d08a'),
      ('flowme_private.tu_alarm_month_day_v1(jsonb,date)','f3c633927d4c0db053dc88a168189396'),
      ('flowme_private.tu_alarm_day_check_v1(uuid,jsonb,date,boolean)','77095afb906675c4901f420fbaa54476'),
      ('flowme_private.tu_alarm_matches_v1(uuid,jsonb,date)','9b48e80aa0e5c982d2fd76d45d6f1813')
  ) k(sig,digest) left join pg_proc p on p.oid=to_regprocedure(k.sig);
  if present=0 and ix_count=0 then return; end if;
  if same<>4 or ix_count<>2 or to_regprocedure('flowme_private.tu_alarm_rounds_v1(uuid,date,date)') is not null then
    raise exception 'HOLD: alarm day helpers in part or changed (reinstall expects exactly what 90 part 2 keeps)';
  end if;
  raise notice 'REINSTALL: the four day helpers and two indexes kept by 90 part 2 match this file; recreated in place';
end
$reinstall$;

-- This function uses the same kor-lunar 1.7.0 calendar as repeat/lunar-loader.ts.
-- Each year encodes the Gregorian offset from Jan 1 (bits 17+), leap-month length
-- (bit 16), leap-month number (12..15), and the twelve ordinary month lengths (0..11).
-- Lengths are 29 + bit. 1890-01-01 lunar starts on 1890-01-21 Gregorian.
-- The last supported lunar day is 2050-11-18, Gregorian 2050-12-31.
-- Year records were extracted from the candidate's installed public conversion API.
-- Calendar package license:
-- MIT License, Copyright (c) 2025 Munju Jeong
-- Permission is hereby granted, free of charge, to any person obtaining a copy
-- of this software and associated documentation files (the "Software"), to deal
-- in the Software without restriction, including without limitation the rights
-- to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
-- copies of the Software, and to permit persons to whom the Software is
-- furnished to do so, subject to the following conditions:
-- The above copyright notice and this permission notice shall be included in all
-- copies or substantial portions of the Software.
-- THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
-- IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
-- FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
-- AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
-- LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
-- OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
-- SOFTWARE.
create or replace function flowme_private.tu_alarm_lunar_v1(p_year integer, p_month integer, p_day integer, p_leap boolean)
returns date language plpgsql immutable strict security invoker set search_path = ''
as $lunar$
declare
  years constant integer[] := array[
    2632374, 5115306, 3829476, 6164132, 4721994, 3298645, 5638807, 4195670, 2766173, 5245653,
    3967954, 6424402, 4984485, 3693354, 6030923, 4459163, 3230374, 5637482, 4197209, 2763690,
    5244754, 3829157, 6294309, 4721227, 3299675, 5769901, 4457834, 2893237, 5376937, 4095442,
    6557074, 4984101, 3562797, 6031702, 4588213, 3033821, 5637844, 4197801, 2895562, 5246610,
    3827366, 6161703, 4721239, 3365206, 5769946, 4458196, 3094353, 5375817, 4029203, 6425235,
    4982059, 3499291, 5900653, 4590442, 3362212, 5639076, 4197193, 2764107, 5245589, 3701419,
    6161709, 4721325, 3496618, 5770674, 4459940, 3096225, 5508426, 3968405, 6425238, 4982102,
    3564917, 5901013, 4589266, 3163989, 5639845, 4197962, 2766414, 5114523, 3832534, 6161770,
    4721497, 3431346, 5900114, 4327205, 2902827, 5376587, 3967403, 6292141, 4851051, 3630505,
    6032809, 4590994, 3165589, 5639461, 4238925, 6556246, 5112502, 3697389, 6293204, 4722089,
    3432146, 5901970, 4459814, 2897198, 5245527, 3967414, 6425434, 4982484, 3561321, 6031177,
    4589203, 3033751, 5506347, 4065883, 2763438, 5112682, 3702229, 6294436, 4852553, 3300691,
    5769877, 4326701, 2962733, 5245613, 3972010, 6424018, 4984229, 3563178, 6032714, 4590229,
    3164829, 5506390, 4065973, 2763478, 5244626, 3696485, 6164133, 4853322, 3429974, 5639323,
    4326746, 2897261, 5376873, 3981138, 6424402, 4983589, 3631883, 5900875, 4457643, 3035835,
    5506413, 4066153, 2764202, 5246354, 3833509, 6163749, 4721229, 3365453, 5767862, 4195765,
    2962129
  ];
  bits integer;
  leap_month integer;
  leap_length integer;
  n integer;
  ordinary_length integer;
  wanted_length integer;
  days_before integer;
begin
  if p_year not between 1890 and 2050 or p_month not between 1 and 12 or p_day not between 1 and 30
     or (p_year = 2050 and (p_month > 11 or (p_month = 11 and p_day > 18))) then
    return null;
  end if;
  bits := years[p_year - 1889];
  leap_month := (bits >> 12) & 15;
  leap_length := 29 + ((bits >> 16) & 1);
  days_before := bits >> 17;
  for n in 1..p_month - 1 loop
    days_before := days_before + 29 + ((bits >> (n - 1)) & 1);
    if n = leap_month then days_before := days_before + leap_length; end if;
  end loop;
  ordinary_length := 29 + ((bits >> (p_month - 1)) & 1);
  wanted_length := ordinary_length;
  if p_leap and p_month = leap_month then
    days_before := days_before + ordinary_length;
    wanted_length := leap_length;
  end if;
  return make_date(p_year, 1, 1) + days_before + least(p_day, wanted_length) - 1;
end;
$lunar$;

-- One Gregorian monthly/yearly occurrence. A missing fifth weekday consumes no slot.
-- The caller passes a first-of-month date. Interval rows use their own rolling clamp below.
create or replace function flowme_private.tu_alarm_month_day_v1(p_rule jsonb, p_month date)
returns date language plpgsql immutable strict security invoker set search_path = ''
as $month_day$
declare
  month_end date := (p_month::timestamp + interval '1 month - 1 day')::date;
  wd integer;
  nth integer;
  candidate date;
begin
  if extract(day from p_month) <> 1 then return null; end if;
  if p_rule->'period_only' = 'true'::jsonb then return p_month; end if;
  if p_rule ? 'nth' then
    wd := (p_rule#>>'{nth,weekday}')::integer;
    nth := (p_rule#>>'{nth,week}')::integer;
    if wd is null or wd not between 1 and 7 or nth is null or (nth <> -1 and nth not between 1 and 5) then return null; end if;
    if nth = -1 then
      return month_end - ((extract(isodow from month_end)::integer - wd + 7) % 7);
    end if;
    candidate := p_month + ((wd - extract(isodow from p_month)::integer + 7) % 7) + 7 * (nth - 1);
    if candidate <= month_end then return candidate; end if;
    return null;
  end if;
  nth := (p_rule->>'month_day')::integer;
  if nth is null or nth not between 1 and 31 then return null; end if;
  return p_month + least(nth, extract(day from month_end)::integer) - 1;
end;
$month_day$;

-- p_saved permits a live, deliberately touched occurrence to remain off its new grid.
-- It still needs a live template, a day within its bounds and an unexhausted count.
-- p_owner is always explicit: a service worker has no user JWT. The writer passes auth.uid().
create or replace function flowme_private.tu_alarm_day_check_v1(p_owner uuid, p_series jsonb, p_day date, p_saved boolean)
returns boolean language plpgsql stable strict security invoker set search_path = ''
as $day_check$
declare
  rule jsonb := p_series->'rule';
  freq text := rule->>'freq';
  ends_kind text := p_series#>>'{ends,kind}';
  first_day date;
  end_day date;
  stop_day date;
  cap integer;
  stride integer;
  anchor date;
  finished integer;
  first_month date;
  this_month date;
  months_apart integer;
  months_used integer;
  idx integer;
  offset_days integer;
  prior_count integer := 0;
  aligned boolean := false;
  candidate date;
  first_candidate date;
  max_dom integer;
  m_end date;
  saw_february boolean := false;
  week_days integer[];
  wd integer;
  first_wd integer;
  month_num integer;
  chosen_months integer[];
  y integer;
  y_from integer;
  y_to integer;
  span integer;
begin
  if not isfinite(p_day) or p_day < date '0001-01-01' or p_day > date '9999-12-31'
     or p_series->>'id' is null or p_series->>'deleted_at' is not null
     or freq is null or freq not in ('daily','weekdays','weekly','monthly','yearly')
     or ends_kind is null or ends_kind not in ('none','until','count') then return false; end if;
  first_day := (p_series->>'start_date')::date;
  end_day := (p_series#>>'{ends,date}')::date;
  stop_day := (p_series->>'stopped_on')::date;
  if first_day is null or p_day < first_day or (stop_day is not null and p_day >= stop_day)
     or (ends_kind = 'until' and (end_day is null or p_day > end_day)) then return false; end if;
  if ends_kind = 'count' then
    cap := (p_series#>>'{ends,count}')::integer;
    if cap is null or cap <= 0 then return false; end if;
  end if;
  stride := (rule->>'interval')::integer;
  if stride is not null then
    if freq not in ('daily','weekly','monthly') or stride < 1
       or stride > (case freq when 'daily' then 365 when 'weekly' then 52 else 24 end)
       or (rule ? 'from' and rule->>'from' is distinct from 'plan') then return false; end if;
    if rule->>'from' is distinct from 'plan' then
      -- Latest by scheduled day, not by edit time or max(done_on). Pre-migration history before start is excluded.
      if cap is null then
        select coalesce(o.done_on, o.day) into anchor
        from flowme_private.tu_occurrences_v1 o
        where o.owner_id = p_owner and o.repeat_id = p_series->>'id' and o.day >= first_day
          and o.deleted_at is null and o.status = 'done'
        order by o.day desc limit 1;
      else
        select coalesce(o.done_on, o.day), count(*) over () into anchor, finished
        from flowme_private.tu_occurrences_v1 o
        where o.owner_id = p_owner and o.repeat_id = p_series->>'id' and o.day >= first_day
          and o.deleted_at is null and o.status = 'done'
        order by o.day desc limit 1;
        cap := cap - coalesce(finished, 0);
        if cap <= 0 then return false; end if;
      end if;
      if anchor is not null then
        first_day := case when freq = 'monthly' then (anchor + make_interval(months => stride))::date
                          else anchor + stride * (case when freq = 'weekly' then 7 else 1 end) end;
      end if;
    end if;
    if p_day < first_day then return p_saved; end if;
  end if;
  if freq = 'yearly' and rule->>'calendar' = 'lunar' then
    if p_day not between date '1890-01-21' and date '2050-12-31' then return false; end if;
    -- The lunar twelfth month can fall in the next solar year. The finite table bounds the count scan.
    y_from := greatest(1890, extract(year from (case when cap is null then p_day else first_day end))::integer - 1);
    y_to := least(2050, extract(year from p_day)::integer);
    for y in y_from..y_to loop
      candidate := flowme_private.tu_alarm_lunar_v1(y, (rule->>'month')::integer,
              (rule->>'month_day')::integer, coalesce(rule->'leap' = 'true'::jsonb, false));
      if candidate >= first_day and candidate < p_day then prior_count := prior_count + 1; end if;
      if candidate = p_day then aligned := true; end if;
    end loop;
  elsif freq in ('daily','weekdays','weekly') then
    offset_days := p_day - first_day;
    if stride is not null then
      if freq = 'weekly' then stride := stride * 7; end if;
      aligned := offset_days % stride = 0;
      prior_count := (offset_days + stride - 1) / stride;
    else
      week_days := case when freq = 'daily' then array[1,2,3,4,5,6,7]
                        when freq = 'weekdays' then array[1,2,3,4,5]
                        when rule->'period_only' = 'true'::jsonb then array[1]
                        else array(select value::integer from jsonb_array_elements_text(rule->'weekdays')) end;
      if cardinality(week_days) = 0 then return false; end if;
      aligned := extract(isodow from p_day)::integer = any(week_days);
      if cap is not null then
        prior_count := (offset_days / 7) * cardinality(week_days);
        for idx in 0..(offset_days % 7) - 1 loop
          if extract(isodow from first_day + idx)::integer = any(week_days) then prior_count := prior_count + 1; end if;
        end loop;
      end if;
    end if;
  else
    first_month := date_trunc('month', first_day::timestamp)::date;
    this_month := date_trunc('month', p_day::timestamp)::date;
    months_apart := (extract(year from this_month)::integer - extract(year from first_month)::integer) * 12
                    + extract(month from this_month)::integer - extract(month from first_month)::integer;
    if stride is not null then
      -- Jan 31 -> Feb 28 -> Mar 28. A non-interval monthly rule instead clamps each target month independently.
      months_used := months_apart / stride;
      max_dom := extract(day from first_day)::integer;
      for idx in 1..least(months_used, 4800) loop
        exit when max_dom <= 28;
        m_end := (first_month + make_interval(months => idx * stride + 1) - interval '1 day')::date;
        max_dom := least(max_dom, extract(day from m_end)::integer);
        saw_february := saw_february or extract(month from m_end) = 2;
        exit when ((idx * stride) % 12 = 0 and not saw_february) or (idx * stride) % 4800 = 0;
      end loop;
      candidate := (first_month + make_interval(months => months_used * stride))::date + max_dom - 1;
      aligned := candidate = p_day;
      prior_count := months_used + (candidate < p_day)::integer;
    elsif freq = 'yearly' then
      chosen_months := case when rule ? 'months' then array(select value::integer from jsonb_array_elements_text(rule->'months'))
                            else array[(rule->>'month')::integer] end;
      if cardinality(chosen_months) = 0 then return false; end if;
      y_from := extract(year from first_day)::integer;
      y_to := extract(year from p_day)::integer;
      foreach month_num in array chosen_months loop
        if month_num is null or month_num not between 1 and 12 then return false; end if;
        candidate := flowme_private.tu_alarm_month_day_v1(rule, make_date(y_to, month_num, 1));
        if candidate = p_day then aligned := true; end if;
        if cap is not null then
          first_candidate := flowme_private.tu_alarm_month_day_v1(rule, make_date(y_from, month_num, 1));
          span := y_to - y_from + 1 - (first_candidate < first_day)::integer - (candidate >= p_day)::integer;
          prior_count := prior_count + greatest(0, span);
        end if;
      end loop;
    else
      candidate := flowme_private.tu_alarm_month_day_v1(rule, this_month);
      aligned := coalesce(candidate = p_day, false);
      if cap is not null then
        prior_count := months_apart;
        if rule#>>'{nth,week}' = '5' then
          -- In complete months every weekday occurs 4 or 5 times. Excess over 4 counts exactly the fifth weekdays.
          wd := (rule#>>'{nth,weekday}')::integer;
          first_wd := (wd - extract(isodow from first_month)::integer + 7) % 7;
          span := this_month - first_month;
          prior_count := case when span <= first_wd then 0 else 1 + (span - 1 - first_wd) / 7 end - 4 * months_apart;
        end if;
        first_candidate := flowme_private.tu_alarm_month_day_v1(rule, first_month);
        if months_apart > 0 and first_candidate < first_day then prior_count := prior_count - 1; end if;
        if candidate >= first_day and candidate < p_day then prior_count := prior_count + 1; end if;
      end if;
    end if;
  end if;
  return (p_saved or coalesce(aligned, false)) and (cap is null or prior_count < cap);
exception when data_exception then
  -- Invalid legacy shapes never take down the other accounts' minute or approximate an unsupported date.
  return false;
end;
$day_check$;

create or replace function flowme_private.tu_alarm_matches_v1(p_owner uuid, p_series jsonb, p_day date)
returns boolean language sql stable strict security invoker set search_path = ''
as $matches$
  select flowme_private.tu_alarm_day_check_v1(p_owner, p_series, p_day, false)
$matches$;

-- These two indexes serve the owner/day lookup and interval's last completion respectively.
-- Candidate owners are selected by the dispatcher's indexed time and override probes before calling rounds.
create index if not exists tu_alarm_occ_day_ix_v1 on flowme_private.tu_occurrences_v1 (owner_id, day, repeat_id)
  where deleted_at is null;
create index if not exists tu_alarm_round_done_ix_v1 on flowme_private.tu_occurrences_v1 (owner_id, repeat_id, day desc)
  include (done_on) where status = 'done' and deleted_at is null;

-- One account, one execution day. Untouched virtual days are not written to the occurrence table.
-- N1 needs untimed daily rounds too, so the result deliberately allows start_time NULL.
-- N2 filters it upstream. Non-day periods, tombstoned templates and stopped series have no scheduled delivery.
-- After a split a still-active successor may have a saved day whose true detail id is its predecessor's id.
-- The current active template controls the series switch; the stored occurrence provides its own exact time/title/opt-out.
create function flowme_private.tu_alarm_rounds_v1(p_owner uuid, p_day date, p_today date)
returns table (series_id text, round_day date, start_time time, title text, item_off boolean)
language sql stable strict security invoker set search_path = ''
as $rounds$
  with recursive series as materialized (
    select r.id, r.prev_repeat_id, r.start_date, r.stopped_on, r.ends, r.deleted_at,
           r.rule, r."time", r.title, r.notify_off, r.seq, r.memo
    from flowme_private.tu_repeats_v1 r where r.owner_id = p_owner
  ), day_hits as materialized (
    -- A tombstone from undoing the first occ.put removes the exception. A real skip has status=skipped.
    select o.repeat_id, o.status, o.detached_task_id, o."time", o.title_snapshot, o.ext, o.seq, o.updated_at,
           o.percent, o.amount, o.started_at, o.done_kind, o.done_on, o.done_item_ids, o.memo
    from flowme_private.tu_occurrences_v1 o
    where o.owner_id = p_owner and o.day = p_day and o.deleted_at is null
  ), lineage(seed, member, predecessor, trail) as (
    select s.id, s.id, s.prev_repeat_id, array[s.id]
    from series s where p_day <= p_today and exists (select 1 from day_hits)
    union all
    select l.seed, l.predecessor, previous.prev_repeat_id, array_append(l.trail, l.predecessor)
    from lineage l left join series previous on previous.id = l.predecessor
    where l.predecessor is not null and not (l.predecessor = any(l.trail))
  ), families as materialized (
    -- A missing ancestor is still a common root for its descendants. A corrupt cycle has no root.
    select l.seed, l.member as family, cardinality(l.trail) - 1 as depth
    from lineage l where l.predecessor is null
  ), family_members as (
    select seed, family, depth from families
    union
    -- Purge can remove a predecessor template while its completed/open history survives
    -- (repeat/engine.test.ts). It must participate in ranking before live-source checks.
    select f.family, f.family, 0 from families f
  ), ranges as (
    -- r2 (Codex P1-3, repeat/projection.ts rangeOf): the live member whose own dates hold the day, deeper split on a tie.
    select distinct on (f.family) f.family, s.id as range_id
    from family_members f join series s on s.id = f.seed
    where s.deleted_at is null and s.start_date <= p_day
    order by f.family, s.start_date desc, f.depth desc
  ), split_pairs as (
    -- The split links from that member back to the root: (earlier repeat, the repeat split from it).
    select l.predecessor as member_id, l.member as successor_id
    from ranges g join lineage l on l.seed = g.range_id
    where l.predecessor is not null
  ), left_rows as (
    -- repeat/projection.ts leftBySplit (next14d): a row a split left on its day holds nothing of its own (no record, record
    -- version 0, no 이번만 values, no second memo, a title and HH:MM that are the successor's or its own repeat's). It does
    -- not own the day; with no other row the range member's virtual round does.
    -- r3 (Codex r2 P1-3): a row without own_values reads false here, not NULL (NULL left every such row owning the day), and a
    -- muted row (ext.notify_off, '이번 차례만 알리지 않기') holds a choice of its own and keeps the day, as leftBySplit does.
    -- r4 원칙 5 (Codex r3 P1-3): a memo is trimmed of exactly what the app's String.prototype.trim removes (repeat/memo.ts
    -- MEMO_TRIM_CHARS, 25 characters with U+3000), so a memo of spaces alone reads empty on both sides.
    select h.repeat_id
    from split_pairs sp
    join day_hits h on h.repeat_id = sp.member_id
    join series m on m.id = sp.member_id
    join series n on n.id = sp.successor_id
    cross join (select E'\u0009\u000A\u000B\u000C\u000D\u0020\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF'::text as chars) ws
    where n.start_date <= p_day
      and h.status = 'open' and coalesce(h.percent, 0) = 0 and h.amount is null and h.started_at is null
      and h.done_kind is null and h.done_on is null and coalesce(jsonb_array_length(h.done_item_ids), 0) = 0
      and coalesce((h.ext->>'recVer')::bigint,
                   case when (h.ext#>>'{version,row}')::bigint = h.seq then (h.ext#>>'{version,s}')::bigint else h.seq end) = 0
      and not coalesce(jsonb_typeof(h.ext->'own_values') in ('object', 'array') and h.ext->'own_values' not in ('{}'::jsonb, '[]'::jsonb), false)
      and not coalesce(h.ext->'notify_off' = 'true'::jsonb, false)
      and (nullif(btrim(h.memo, ws.chars), '') is null
           or nullif(btrim(h.memo, ws.chars), '') = nullif(btrim(m.memo, ws.chars), '')
           or nullif(btrim(h.memo, ws.chars), '') = nullif(btrim(n.memo, ws.chars), ''))
      and (h.title_snapshot = n.title or h.title_snapshot = m.title)
      and (coalesce(to_char(h."time", 'HH24:MI'), '') = coalesce(to_char(n."time", 'HH24:MI'), '')
           or coalesce(to_char(h."time", 'HH24:MI'), '') = coalesce(to_char(m."time", 'HH24:MI'), ''))
  ), winner as (
    -- Closed/detached rows must participate in ranking so an older or virtual open round cannot reappear.
    select distinct on (f.family) f.family, h.repeat_id
    from family_members f join day_hits h on h.repeat_id = f.seed
    where not exists (select 1 from left_rows x where x.repeat_id = h.repeat_id)
    order by f.family, (case when h.seq > 0 then h.seq end) desc nulls first,
             h.updated_at desc, f.depth desc, h.repeat_id collate "C" desc
  ), chosen as (
    select a.*, coalesce(w.repeat_id, a.id) as detail_id, coalesce(f.depth,0) as depth
    from series a
    left join families f on f.seed = a.id
    left join winner w on w.family = f.family
    where a.deleted_at is null and a.start_date <= p_day
      and (a.stopped_on is null or p_day < a.stopped_on)
      and a.rule->'period_only' is distinct from 'true'::jsonb
      and (p_day > p_today or not exists (select 1 from day_hits) or f.seed is not null)
  ), live as (
    select a.id as active_id, a.depth, a.seq, a.detail_id,
           case when h.repeat_id is null then a."time" else h."time" end as actual_time,
           case when h.repeat_id is null then a.title else h.title_snapshot end as actual_title,
           a.notify_off or coalesce(h.ext->'notify_off' = 'true'::jsonb, false) as off_value
    from chosen a
    join series stored_series on stored_series.id = a.detail_id and stored_series.deleted_at is null
    left join day_hits h on h.repeat_id = a.detail_id
      and not exists (select 1 from left_rows x where x.repeat_id = h.repeat_id)
    where (h.repeat_id is null or (h.status = 'open' and h.detached_task_id is null))
      and flowme_private.tu_alarm_day_check_v1(
            p_owner, jsonb_build_object('id', a.id, 'start_date', a.start_date, 'rule', a.rule, 'ends', a.ends,
                                        'stopped_on', a.stopped_on, 'deleted_at', a.deleted_at),
            p_day, h.repeat_id is not null)
  )
  select distinct on (l.detail_id) l.detail_id, p_day, l.actual_time, l.actual_title, l.off_value
  from live l
  order by l.detail_id, l.depth desc, l.seq desc, l.active_id collate "C" desc
$rounds$;

-- Installed by the schema-owning migration role. The scheduler and existing authenticated
-- dispatcher call these helpers through their already-restricted wrappers, never directly over PostgREST.
revoke all on function flowme_private.tu_alarm_lunar_v1(integer,integer,integer,boolean) from public, anon, authenticated, service_role;
revoke all on function flowme_private.tu_alarm_month_day_v1(jsonb,date) from public, anon, authenticated, service_role;
revoke all on function flowme_private.tu_alarm_day_check_v1(uuid,jsonb,date,boolean) from public, anon, authenticated, service_role;
revoke all on function flowme_private.tu_alarm_matches_v1(uuid,jsonb,date) from public, anon, authenticated, service_role;
revoke all on function flowme_private.tu_alarm_rounds_v1(uuid,date,date) from public, anon, authenticated, service_role;

-- Detached originals have status='detached' above. The dispatcher's task branch includes the
-- resulting ordinary task (repeat_from.{repeat_id,day}) and excludes the hidden migration source
-- (repeat_from.migration_series = task.id), as in repeat/source.ts. Folder pause is applied upstream.
commit;
