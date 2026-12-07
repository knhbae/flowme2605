-- FlowMe 시각 알림 1단계 (N1 아침 시각 + N2 시작 전, 12/7 승인). 03: 기기 동의·원장·발송 함수. 적용만으로 예약은 바뀌지 않음. 01 뒤.
-- 출처: Codex 설계 초안 sql-drafts/alarm-n1n2 (설계 codex-alarm-n1n2-design-20261207-0046). 적용·예약 전환은 운영자(총괄)가 한다.
-- 설계 초안 · DB 실행 NOT_RUN. 00, 01, 02를 대조한 뒤 승인된 DB에서만 검토한다.
-- 이 파일을 적용해도 예약은 바뀌지 않는다. 마지막의 운영자 전환은 별도 승인 대상이다.
-- r3 (Codex r2 재검토, 원칙별 수정): 규칙 3 아침 요약은 발송을 시도한 뒤에만 그날 처리(last_sent_on)한다 — 08:00 호환
-- 경로도 원장(legacy 행)으로 보내고, 잃은 응답은 08:05 전에 다시 이어 보낸다. 규칙 5 호출당 16건 동시·12초, tick
-- 32건마다 호출 하나(최대 8). 규칙 6 어느 경로도 계정의 구독 전체나 갱신된 구독을 지우지 못한다(11/23 remove·drop 강화).
-- 추가 6 switch(true)는 KST 00:00~05:50에만. P2-3 보관은 29일 기준으로 지워 30일을 넘기지 않는다.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '2s';

-- r2 (item 6 결합): tu_account_clear_v1은 기준(2d59b4fa…) 또는 item 6(20261207130000)만 적용된 본문(645453af…)을 받는다.
-- r3 (규칙 6): 아래에서 바꾸는 11/23 tu_push_remove_v1·tu_push_drop_v1도 원문 그대로여야 한다(다시 설치면 강화본).
do $guard$
begin
  if coalesce((select md5(replace(prosrc, chr(13), '')) from pg_proc
      where oid = to_regprocedure('flowme_private.tu_account_clear_v1()'))
       not in ('2d59b4fad4cf3330c85e4b3e1646c485', '645453af51ad52c144485fba3aa76e07'), true)
     or (select md5(replace(prosrc, chr(13), '')) from pg_proc
         where oid = to_regprocedure('flowme_private.tu_morning_rows_internal_v1(uuid,date)'))
       is distinct from '48e3db00a94964f570523d5678f063cc'
     -- r4 원칙 9: 90 2부 뒤 다시 설치할 때는 이 파일이 강화해 남긴 본문(473a3618…, af4a41bc…)도 받는다(아래에서 같은 본문으로 다시 만든다).
     or coalesce((select md5(replace(prosrc, chr(13), '')) from pg_proc
         where oid = to_regprocedure('flowme_private.tu_push_remove_v1(text)'))
       not in ('5c92570363aab83ca44268d54c51b2ae', '473a36186cac836ba5666cec281963f4'), true)
     or coalesce((select md5(replace(prosrc, chr(13), '')) from pg_proc
         where oid = to_regprocedure('flowme_private.tu_push_drop_v1(jsonb)'))
       not in ('df9593b673c7d569e1ef97b720e8218e', 'af4a41bc6e443a95826654fc58f57997'), true)
     or to_regprocedure('flowme_private.tu_alarm_rounds_v1(uuid,date,date)') is null then
    raise exception 'HOLD: source definition or prerequisite differs';
  end if;
end
$guard$;

-- 이전 아침 전용 구독은 그대로 읽는다. 새 버전에서 기기를 켜거나 시각 알림에 동의할 때만 N2 허용.
alter table flowme_private.tu_push_v1
  add column alarm_device_id uuid not null default gen_random_uuid(),
  add column alarm_timed_enabled boolean not null default false,
  add constraint tu_push_alarm_device_unique_v1 unique (alarm_device_id);

create function flowme_private.tu_alarm_device_generation_v1() returns trigger
language plpgsql security invoker set search_path = '' as $body$
begin
  if new.owner_id is distinct from old.owner_id then
    new.alarm_device_id := gen_random_uuid();
    new.alarm_timed_enabled := false;
  elsif (new.p256dh, new.auth) is distinct from (old.p256dh, old.auth) then
    -- 동일 소유자의 키 갱신은 같은 기기다. 세대 시각을 바꾸어 예전 410을 차단한다.
    new.updated_at := clock_timestamp();
  end if;
  return new;
end
$body$;
create trigger tu_alarm_device_generation_v1 before update on flowme_private.tu_push_v1
for each row execute function flowme_private.tu_alarm_device_generation_v1();

create table flowme_private.tu_alarm_control_v1 (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  old_job_id bigint, old_command text, pruned_on date,
  -- r4 원칙 8: 마지막으로 켠 시각. 그날 켜기 전에 이미 지난 아침 시각은 이 시각에 한 번 보낸다.
  enabled_at timestamptz
);
insert into flowme_private.tu_alarm_control_v1(singleton) values (true);
create table flowme_private.tu_alarm_log_v1 (
  owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade,
  device_id uuid not null, -- 구독 삭제 뒤에도 30일간 결과를 보관. endpoint·키·제목은 복사하지 않는다.
  kind text not null check (kind in ('morning','task','repeat')),
  item_key text not null,
  round_day date not null, start_min smallint not null,
  slot_at timestamptz not null, fire_at timestamptz not null, expires_at timestamptz not null,
  carry_day date,
  state text not null check (state in ('queued','leased','posting','accepted','quiet','gone','stale','failed','unknown')),
  attempts smallint not null default 0, next_try timestamptz not null default now(),
  lease_token uuid unique, lease_until timestamptz, subscription_version timestamptz,
  -- r3 규칙 3: legacy = 새 예약이 꺼져 있을 때 08:00 호환 경로가 넣은 행(그 경로만 보낸다). lease_claim = 그 행을
  -- 차지한 take 호출(응답을 잃으면 같은 claim으로 다시 받아 간다).
  legacy boolean not null default false, lease_claim uuid,
  created_at timestamptz not null default now(),
  primary key (owner_id,device_id,kind,item_key,round_day,start_min),
  check ((kind = 'morning' and item_key = '' and start_min = -1)
      or (kind <> 'morning' and item_key <> '' and start_min between 0 and 1439)),
  check (expires_at > fire_at)
);
alter table flowme_private.tu_alarm_control_v1 enable row level security;
alter table flowme_private.tu_alarm_control_v1 force row level security;
alter table flowme_private.tu_alarm_log_v1 enable row level security;
alter table flowme_private.tu_alarm_log_v1 force row level security;
revoke all on flowme_private.tu_alarm_log_v1, flowme_private.tu_alarm_control_v1 from public, anon, authenticated, service_role;
create index tu_alarm_pending_ix_v1 on flowme_private.tu_alarm_log_v1(next_try, fire_at) where state in ('queued','leased');
create index tu_alarm_expiry_ix_v1 on flowme_private.tu_alarm_log_v1(expires_at) where state in ('queued','leased','posting');
create index tu_alarm_carry_ix_v1 on flowme_private.tu_alarm_log_v1(owner_id,carry_day) where state = 'quiet';
create index tu_alarm_retention_ix_v1 on flowme_private.tu_alarm_log_v1(created_at);
create index tu_alarm_claim_ix_v1 on flowme_private.tu_alarm_log_v1(lease_claim) where state = 'leased';
create index tu_alarm_task_clock_ix_v1 on flowme_private.tu_tasks_v1(owner_id,do_date,do_time)
  where status = 'open' and deleted_at is null and do_unit = 'day' and do_time is not null;
create index tu_alarm_template_clock_ix_v1 on flowme_private.tu_repeats_v1(owner_id,"time")
  where deleted_at is null and "time" is not null;
create index tu_alarm_override_clock_ix_v1 on flowme_private.tu_occurrences_v1(owner_id,day,"time")
  where deleted_at is null and status = 'open' and "time" is not null;

-- 계정 삭제 검사에서 정확히 이 원장만 소유 표·허용된 FK 자식 양쪽에 등록. 기존 검사/권한 보존.
-- r2 (item 6 결합): item 6(20261207130000)은 같은 두 목록의 'tu_time_blocks_v1' 뒤에 'tu_anchor_series_v1'을 넣는다. 이미
-- 들어 있으면 이 원장을 그 뒤에 넣어, 어느 순서로 적용해도 결과 본문이 같다(알림만 dc133fcf…, 알림+item 6 cc4eb79b…).
do $erase_guard$
declare
  object_id oid := 'flowme_private.tu_account_clear_v1()'::regprocedure;
  def text := pg_get_functiondef(object_id);
  before_hash text := (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid=object_id);
  with_item6 boolean := before_hash = '645453af51ad52c144485fba3aa76e07';
  old_end text := case when with_item6 then '''tu_record_notes_v1'',''tu_time_blocks_v1'',''tu_anchor_series_v1'''
                       else '''tu_record_notes_v1'',''tu_time_blocks_v1''' end;
  new_end text := old_end || ',''tu_alarm_log_v1''';
  after_hash text := case when with_item6 then 'cc4eb79b093e8570ee0561474e17771d' else 'dc133fcfb20ccf9932efb49178136188' end;
begin
  if before_hash is null or before_hash not in ('2d59b4fad4cf3330c85e4b3e1646c485','645453af51ad52c144485fba3aa76e07') then
    raise exception 'HOLD: deletion guard source differs';
  end if;
  if (length(def)-length(replace(def,old_end,'')))/length(old_end) <> 2 then
    raise exception 'HOLD: two deletion allow-lists expected';
  end if;
  execute replace(def,old_end,new_end);
  if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid=object_id) is distinct from after_hash then
    raise exception 'HOLD: deletion guard drift';
  end if;
end
$erase_guard$;

-- r3 규칙 6 (Codex r2 P1-12, P1-7): 어느 경로(옛 앱 라우트·옛 Edge·새 Edge)도 계정의 구독 전체나 갱신된 구독을 지우지
-- 못한다. 이름·인자·반환형·보안 속성이 같은 create or replace라 기존 권한(remove는 authenticated, drop은 service_role)이
-- 그대로 남는다. 90은 이 두 함수를 되돌리지 않는다(03의 열을 쓰지 않아 03을 철거해도 그대로 동작한다).
create or replace function flowme_private.tu_push_remove_v1(target text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $remove$
declare actor uuid := auth.uid();
begin
  if actor is null or flowme_private.live_session_v1() is not true then
    return '{"ok":false,"reason":"unauthenticated"}'::jsonb;
  end if;
  -- r3: one device only. A request without an endpoint (the 11/23 route's "all off") removes nothing.
  if target is null then return '{"ok":false,"reason":"endpoint-required"}'::jsonb; end if;
  delete from flowme_private.tu_push_v1 p where p.owner_id = actor and p.endpoint = target;
  return pg_catalog.jsonb_build_object('ok', true, 'value', pg_catalog.jsonb_build_object('on',
    exists (select 1 from flowme_private.tu_push_v1 p where p.owner_id = actor and p.morning)));
end;
$remove$;
create or replace function flowme_private.tu_push_drop_v1(gone jsonb)
returns jsonb language sql volatile security definer set search_path = ''
as $drop$
  -- r3: a 404/410 deletes a subscription only at the version it was sent to (updated_at). An entry without a version
  -- (the 11/23 Edge's owner+endpoint) deletes nothing, so a late answer never removes the same endpoint's renewed keys.
  with pairs as (
    select (g->>'owner')::uuid as owner_id, g->>'endpoint' as endpoint, (g->>'version')::timestamptz as version
      from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(gone) = 'array' then gone else '[]'::jsonb end) g
     where g->>'owner' ~ '^[0-9a-f-]{36}$' and g->>'endpoint' like 'https://%'
       and g->>'version' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[ T][0-9:.]+([+-][0-9:]+|Z)?$'
  ), removed as (
    delete from flowme_private.tu_push_v1 p using pairs x
     where p.owner_id = x.owner_id and p.endpoint = x.endpoint and p.updated_at = x.version returning 1
  )
  select pg_catalog.jsonb_build_object('ok', true, 'dropped', (select count(*) from removed));
$drop$;

create function flowme_private.tu_alarm_prefs_v1(v jsonb)
returns table (morning boolean, morning_time time, timed boolean, lead_min integer,
               quiet boolean, quiet_from time, quiet_to time)
language sql immutable security invoker set search_path = '' as $body$
  select case when jsonb_typeof(v->'morning')='boolean' then (v->>'morning')::boolean else true end,
         case when v->>'morningTime' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then (v->>'morningTime')::time else time '08:00' end,
         case when jsonb_typeof(v->'timed')='boolean' then (v->>'timed')::boolean else true end,
         case when jsonb_typeof(v->'leadMinutes')='number' then
           case when (v->>'leadMinutes')::numeric between 0 and 1440
                  and (v->>'leadMinutes')::numeric=trunc((v->>'leadMinutes')::numeric)
                then (v->>'leadMinutes')::numeric::integer else 10 end else 10 end,
         case when jsonb_typeof(v->'quiet')='boolean' then (v->>'quiet')::boolean else true end,
         case when v->>'quietFrom' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then (v->>'quietFrom')::time else time '22:00' end,
         case when v->>'quietTo' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then (v->>'quietTo')::time else time '07:00' end
$body$;
create function flowme_private.tu_alarm_quiet_v1(at_time time, enabled boolean, qfrom time, qto time)
returns boolean language sql immutable security invoker set search_path = '' as $body$
  select enabled and case when qfrom=qto then true when qfrom<qto then at_time>=qfrom and at_time<qto
                          else at_time>=qfrom or at_time<qto end
$body$;
create function flowme_private.tu_alarm_folder_live_v1(actor uuid, folder text)
returns boolean language sql stable security invoker set search_path = '' as $body$
  select folder is null or (
    not exists(select from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=folder
               and coalesce(f.ext->>'flow_paused_at','') <> '')
    and not exists(select from flowme_private.tu_flow_imports_v1 i where i.owner_id=actor and i.folder_id=folder
               and i.paused_at is not null and i.flow_ref->>'undone' is distinct from 'true'))
$body$;
-- r2 (Codex P1-5): 위 할 일이 모두 살아 있고, 위 할 일이 속한 폴더도 쉬는 중인 Flow가 아니어야 한다.
-- 가져온 Flow의 하위 할 일은 folder_id가 비어 있어 위 할 일의 폴더로 판단한다.
create function flowme_private.tu_alarm_parents_live_v1(actor uuid, task_id text, parent text)
returns boolean language sql stable security invoker set search_path = '' as $body$
  with recursive walk(id, folder, seen) as (
    select parent,null::text,array[task_id]
    union all
    select a.parent_id,a.folder_id,w.seen||a.id from walk w
    join flowme_private.tu_tasks_v1 a on a.owner_id=actor and a.id=w.id
    where a.deleted_at is null and a.id<>all(w.seen)
  )
  select exists(select from walk where id is null)
    and not exists(select from walk w where w.folder is not null
                   and not flowme_private.tu_alarm_folder_live_v1(actor,w.folder))
$body$;

create function flowme_private.tu_alarm_items_v1(actor uuid, on_day date, as_of date, at_min time)
returns table (kind text, item_key text, round_day date, start_time time, title text, item_off boolean)
language sql stable security invoker set search_path = '' as $body$
  -- 키·날짜가 있는 개인 할 일만. 본문 속 '14:00'이나 캘린더/시간 블록을 읽어 일정을 만들지 않는다.
  select 'task', t.id, t.do_date, date_trunc('minute',on_day+t.do_time)::time, t.title, t.notify_off
  from flowme_private.tu_tasks_v1 t
  where t.owner_id=actor and t.status='open' and t.deleted_at is null and t.do_unit='day' and t.do_date=on_day
    and t.do_time is not null and t.do_time>=at_min and (at_min=time '23:59' or t.do_time<at_min+interval '1 minute')
    and (t.repeat_from->>'migration_series') is distinct from t.id
    and flowme_private.tu_alarm_folder_live_v1(actor,t.folder_id)
    and flowme_private.tu_alarm_parents_live_v1(actor,t.id,t.parent_id)
  union all
  select 'repeat',r.series_id,r.round_day,date_trunc('minute',on_day+r.start_time)::time,r.title,r.item_off
  from flowme_private.tu_alarm_rounds_v1(actor,on_day,as_of) r
  join flowme_private.tu_repeats_v1 s on s.owner_id=actor and s.id=r.series_id
  where r.start_time>=at_min and (at_min=time '23:59' or r.start_time<at_min+interval '1 minute')
    and flowme_private.tu_alarm_folder_live_v1(actor,s.folder_id)
    and (exists(select from flowme_private.tu_repeats_v1 b where b.owner_id=actor and b.deleted_at is null
                 and b."time">=at_min and (at_min=time '23:59' or b."time"<at_min+interval '1 minute'))
      or exists(select from flowme_private.tu_occurrences_v1 o where o.owner_id=actor and o.day=on_day
                 and o.deleted_at is null and o.status='open' and o."time">=at_min
                 and (at_min=time '23:59' or o."time"<at_min+interval '1 minute')))
$body$;

-- 같은 기기 여러 대의 조용한 기록을 한 건으로 합친다. 시각·상태를 현재 원본과 다시 맞춘다.
create function flowme_private.tu_alarm_summary_v1(actor uuid, today date)
returns jsonb language sql stable security invoker set search_path = '' as $body$
  with live as materialized (
    select t.*,p.title as parent_title
    from flowme_private.tu_tasks_v1 t
    left join flowme_private.tu_tasks_v1 p on p.owner_id=t.owner_id and p.id=t.parent_id
    where t.owner_id=actor and t.deleted_at is null and t.status='open'
      and (t.parent_id is null or (t.do_unit<>'none' and t.do_date is not null))
      and (t.repeat_from->>'migration_series') is distinct from t.id
      and flowme_private.tu_alarm_folder_live_v1(actor,t.folder_id)
      and flowme_private.tu_alarm_parents_live_v1(actor,t.id,t.parent_id)
  ), todays as materialized (
    select 'task'::text as item_kind,id,title,do_unit,do_date,do_time,due_date,sort_key,parent_title from live
    where (do_unit='day' and do_date=today) or due_date=today
    union all
    select 'repeat',r.series_id,r.title,'day',r.round_day,r.start_time,null::date,''::text,null::text
    from flowme_private.tu_alarm_rounds_v1(actor,today,today) r
    join flowme_private.tu_repeats_v1 s on s.owner_id=actor and s.id=r.series_id
    where flowme_private.tu_alarm_folder_live_v1(actor,s.folder_id)
  ), suppressed as (
    select distinct l.kind,l.item_key,l.round_day,l.start_min
    from flowme_private.tu_alarm_log_v1 l where l.owner_id=actor and l.carry_day=today and l.state='quiet'
  ), carry as materialized (
    select s.*, item.title, exists(select from todays t where t.item_kind=s.kind and t.id=s.item_key
      and (s.kind='task' or t.do_date=s.round_day)) as already_counted
    from suppressed s
    cross join lateral flowme_private.tu_alarm_items_v1(actor,s.round_day,s.round_day,
      time '00:00'+s.start_min*interval '1 minute') item
    where item.kind=s.kind and item.item_key=s.item_key and not item.item_off
  ), first_due as (select * from todays where due_date=today order by do_time nulls last,sort_key,id limit 1),
  first_timed as (select * from todays where do_unit='day' and do_date=today and do_time is not null
                  order by do_time,sort_key,item_kind,id limit 1),
  first_two as (select * from todays order by do_time nulls last,sort_key,item_kind,id limit 2)
  select jsonb_build_object(
    'total',(select count(*) from todays),'due',(select count(*) from todays where due_date=today),
    'overdue',(select count(*) from live where not (coalesce(own_values,'{}'::jsonb) ? 'milestone') and
      (due_date<today or (due_date is null and do_date is not null and case do_unit
        when 'day' then do_date when 'week' then do_date+6
        when 'month' then (date_trunc('month',do_date)+interval '1 month - 1 day')::date
        when 'year' then (date_trunc('year',do_date)+interval '1 year - 1 day')::date end<today))),
    'firstDue',(select title from first_due),'firstDueParent',(select parent_title from first_due),
    'firstTimed',(select jsonb_build_object('time',to_char(do_time,'HH24:MI'),'title',title,'parent',parent_title) from first_timed),
    'titles',coalesce((select jsonb_agg(title order by do_time nulls last,sort_key,item_kind,id) from first_two),'[]'::jsonb),
    'titleParents',coalesce((select jsonb_agg(parent_title order by do_time nulls last,sort_key,item_kind,id) from first_two),'[]'::jsonb),
    'quietCount',(select count(*) from carry),'quietExtra',(select count(*) from carry where not already_counted),
    'firstQuiet',(select title from carry order by already_counted,round_day,start_min,kind,item_key limit 1))
$body$;

-- N2 후보 창 [slot,slot+1분). DB의 유효 time은 초까지 있을 수 있어 앱처럼 표시 분을 쓴다.
-- N1은 (slot-5분,slot]에서 이미 지난 설정 시각을 선택한다. 07:32를 07:30에 보내지 않는다.
create function flowme_private.tu_alarm_due_v1(mode text, slot timestamptz, only_owner uuid)
returns table (owner_id uuid,kind text,item_key text,round_day date,start_min smallint,fire_at timestamptz,
               expires_at timestamptz,is_quiet boolean,carry_day date,content jsonb)
language plpgsql stable security invoker set search_path = '' as $body$
declare
  local_slot timestamp := date_trunc('minute',slot at time zone 'Asia/Seoul');
  since timestamptz := (select c.enabled_at from flowme_private.tu_alarm_control_v1 c where c.singleton and c.enabled);
  since_day date := (since at time zone 'Asia/Seoul')::date;
begin
  if mode='timed' then
    return query
      select a.owner_id,i.kind,i.item_key,i.round_day,
        (extract(hour from i.start_time)::integer*60+extract(minute from i.start_time)::integer)::smallint,
        n.start_at - prefs.lead_min*interval '1 minute',
        least(slot+interval '2 minutes',case when prefs.lead_min>0 then n.start_at else slot+interval '2 minutes' end),
        flowme_private.tu_alarm_quiet_v1(local_slot::time,prefs.quiet,prefs.quiet_from,prefs.quiet_to),
        local_slot::date + case when local_slot::time<prefs.morning_time then 0 else 1 end,
        jsonb_build_object('title',i.title,'time',to_char(i.start_time,'HH24:MI'),'lead',prefs.lead_min)
      from flowme_private.tu_accounts_v1 a
      cross join lateral flowme_private.tu_alarm_prefs_v1(a.settings->'notifications') prefs
      cross join lateral (select local_slot+prefs.lead_min*interval '1 minute' as start_local) d
      -- r4 원칙 5 (Codex r3 P1-3): 회차는 계산하는 시각이 아니라 그 회차가 시작하는 날(KST)을 기준일로 읽는다. 23:55에 계산한
      -- 00:05 회차도 그날 계산과 같은 분할 계보·같은 회차를 고른다.
      cross join lateral flowme_private.tu_alarm_items_v1(a.owner_id,d.start_local::date,d.start_local::date,d.start_local::time) i
      cross join lateral (select (i.round_day+i.start_time) at time zone 'Asia/Seoul' as start_at) n
      where a.state='moved' and a.settings->>'ui_preview'='today-v4' and prefs.timed
        and (only_owner is null or a.owner_id=only_owner) and not i.item_off
        and exists(select from flowme_private.tu_push_v1 p where p.owner_id=a.owner_id and p.morning and p.alarm_timed_enabled);
  elsif mode='morning' then
    return query
      with at_morning as materialized (
        select a.owner_id,d.day,n.due_at,n.until from flowme_private.tu_accounts_v1 a
        cross join lateral flowme_private.tu_alarm_prefs_v1(a.settings->'notifications') prefs
        cross join lateral (select local_slot::date as day union select (local_slot-interval '15 minutes')::date) d
        cross join lateral (select (d.day+prefs.morning_time) at time zone 'Asia/Seoul' as at_time) t
        -- r4 원칙 8 (Codex r3 추가 6): 켠 날(KST) 켜기 전에 이미 지난 아침 시각(06:00 전에 저장한 04:30 등)은 켠 시각에 한 번
        -- 보낸다. 그 뒤 15분 안의 tick이 받고(첫 tick이 늦어도), 그날 이미 받은 기기는 tick의 last_sent_on 조건이 거른다.
        cross join lateral (select t.at_time<=since and d.day=since_day as late) k
        cross join lateral (select case when k.late then since else t.at_time end as due_at,
                                   case when k.late then slot else t.at_time end+interval '5 minutes' as until) n
        where a.state='moved' and a.settings->>'ui_preview'='today-v4' and prefs.morning
          and (only_owner is null or a.owner_id=only_owner)
          and exists(select from flowme_private.tu_push_v1 p where p.owner_id=a.owner_id and p.morning)
          and n.due_at>slot-case when k.late then interval '15 minutes' else interval '5 minutes' end and n.due_at<=slot
          and not flowme_private.tu_alarm_quiet_v1(prefs.morning_time,prefs.quiet,prefs.quiet_from,prefs.quiet_to)
      )
      select a.owner_id,'morning'::text,''::text,a.day,-1::smallint,
        a.due_at,a.until,false,null::date,m.val
      from at_morning a cross join lateral (select flowme_private.tu_alarm_summary_v1(a.owner_id,a.day) as val offset 0) m
      where (m.val->>'total')::integer>0 or (m.val->>'due')::integer>0 or (m.val->>'quietCount')::integer>0;
  else
    raise exception 'unknown alarm mode';
  end if;
end
$body$;

-- 인증된 자기 기기. target 생략을 계정 전체 삭제로 해석하지 않는다.
-- r2 (Codex P1-1): 'set'은 기기 등록만 한다(구버전 '아침 요약 받기' 화면도 같은 요청을 보낸다). 시각 알림 동의는 새 화면이
-- 명시해 보내는 'set-timed'와 'enable-timed'로만 받는다. r2 (P1-8): live는 새 예약이 켜져 있는지(tu_alarm_enabled_v1)다.
create function flowme_private.tu_alarm_device_v1(action text, sub jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $body$
declare
  actor uuid := auth.uid();
  target text := sub->>'endpoint';
  registered jsonb;
  p flowme_private.tu_push_v1%rowtype;
begin
  if actor is null or flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}'; end if;
  if action='state' and target is null then
    -- 구독이 없는 브라우저: 이 기기는 꺼져 있고, 새 예약이 켜져 있는지만 알려 준다.
    if not flowme_private.tu_push_preview_internal_v1(actor) then return '{"ok":false,"reason":"not-enabled"}'; end if;
    return jsonb_build_object('ok',true,'on',false,'timedDevice',false,'live',flowme_private.tu_alarm_enabled_v1());
  end if;
  if target is null or length(target) not between 12 and 1000 then return '{"ok":false,"reason":"endpoint-required"}'; end if;
  -- r4 원칙 7 (Codex r3 새 위험 2, 추가 4): 끄기는 바로 그 구독(endpoint와 두 키)일 때만 지운다. 늦게 온 끄기가 같은
  -- endpoint의 새 키를 지우지 않는다. 미리보기는 보지 않는다(미리보기를 끈 뒤의 로그아웃 정리도 된다). 키가 없는 끄기는
  -- 아무것도 지우지 않는다. 11/23 tu_push_remove_v1(endpoint만)은 구 앱 라우트의 전환기 경로로만 남는다.
  if action='remove' then
    if sub->>'p256dh' is null or sub->>'auth' is null then return '{"ok":false,"reason":"endpoint-required"}'; end if;
    delete from flowme_private.tu_push_v1 b
    where b.owner_id=actor and b.endpoint=target and b.p256dh=sub->>'p256dh' and b.auth=sub->>'auth';
    select b.* into p from flowme_private.tu_push_v1 b where b.owner_id=actor and b.endpoint=target and b.morning;
    return jsonb_build_object('ok',true,'on',p.endpoint is not null,'timedDevice',coalesce(p.alarm_timed_enabled,false),
      'live',flowme_private.tu_alarm_enabled_v1());
  end if;
  if not flowme_private.tu_push_preview_internal_v1(actor) then return '{"ok":false,"reason":"not-enabled"}'; end if;
  if action in ('set','set-timed') then
    registered:=flowme_private.tu_push_set_v1(sub);
    if (registered->>'ok')::boolean is not true then return registered; end if;
  end if;
  if action in ('set-timed','enable-timed') then
    update flowme_private.tu_push_v1 b set alarm_timed_enabled=true
    where b.owner_id=actor and b.endpoint=target and b.morning;
  elsif action not in ('set','state','test') or action is null then return '{"ok":false,"reason":"invalid"}';
  end if;
  select b.* into p from flowme_private.tu_push_v1 b where b.owner_id=actor and b.endpoint=target and b.morning;
  if action='test' then
    if not found then return '{"ok":false,"reason":"no-subscription"}'; end if;
    return jsonb_build_object('ok',true,'owner',actor,'device',p.alarm_device_id,'version',p.updated_at,
      'sub',jsonb_build_object('endpoint',p.endpoint,'p256dh',p.p256dh,'auth',p.auth));
  end if;
  return jsonb_build_object('ok',true,'on',p.endpoint is not null,'timedDevice',coalesce(p.alarm_timed_enabled,false),
    'live',flowme_private.tu_alarm_enabled_v1());
end
$body$;
create function public.flowme_tu_alarm_device_v1(action text, sub jsonb)
returns jsonb language sql volatile security invoker set search_path = '' as $body$
  select flowme_private.tu_alarm_device_v1(action,sub)
$body$;

-- 활성 중에는 새 아침 cron, 운영 복귀 후에는 08:00 호환 경로(tu_alarm_legacy_enqueue_v1)가 하루 한 번 정리한다.
-- r3 (Codex r2 P2-3): 하루 한 번 29일 넘은 기록을 지워, 다음 정리 직전에도 30일("보낸 기록은 30일 동안")을 넘지 않는다.
-- 08:00 호환 경로에서는 같은 트랜잭션이라 정리가 실패하면 그날 넣기도 실패한다(조용히 건너뛰지 않는다).
create function flowme_private.tu_alarm_prune_v1()
returns void language plpgsql volatile security definer set search_path = '' as $body$
declare here timestamp := statement_timestamp() at time zone 'Asia/Seoul';
begin
  if here::time>=time '03:00' then
    update flowme_private.tu_alarm_control_v1 set pruned_on=here::date
      where singleton and pruned_on is distinct from here::date;
    if found then delete from flowme_private.tu_alarm_log_v1 where created_at<statement_timestamp()-interval '29 days'; end if;
  end if;
end
$body$;
-- r3 규칙 3: 유효시간이 지난 행을 닫는다. 늦게 온 finish가 실제 결과를 적을 수 있게 lease_token은 남긴다.
-- r4 원칙 2 (Codex r3 08시 미발송): 그날 보냄(last_sent_on)은 사업자가 받았을 때(finish 'accepted')만 적는다. 보내는 중
-- (posting, 사업자 호출 직전 표시 뒤)에 끝난 행은 결과를 모르므로 unknown으로 닫고 다시 보내지 않되, 보냄으로 적지 않는다.
create function flowme_private.tu_alarm_sweep_v1()
returns void language sql volatile security invoker set search_path = '' as $body$
  update flowme_private.tu_alarm_log_v1 set state=case when state='posting' then 'unknown' else 'stale' end
  where state in ('queued','leased','posting') and expires_at<=statement_timestamp()
$body$;
create function public.flowme_tu_alarm_prune_v1()
returns void language sql volatile security invoker set search_path = '' as $body$
  select flowme_private.tu_alarm_prune_v1()
$body$;

-- r3 규칙 5 (Codex r2 P1-6): 보낼 차례인 행 32개마다 발송 호출 하나(최대 8개)를 건다. 호출 하나는 16건을 한꺼번에 보내고
-- 12초가 지나기 전이면 다음 16건을 받는다. 전송당 7.6초여도 호출 하나가 약 16초에 32건을 끝내므로 tick 한 번(1분)에
-- 256건, 동시에 도래한 120건은 호출 4개가 약 16초에 모두 보낸다(유효시간 최소 1분). 남은 행은 다음 분 tick이 다시 부른다.
create function flowme_private.tu_alarm_tick_v1(mode text)
returns void language plpgsql volatile security invoker set search_path = '' as $body$
declare
  tick timestamptz := date_trunc('minute',statement_timestamp());
  callback_url text;
  callback_token text;
  ready integer;
  calls integer;
begin
  if mode not in ('morning','timed') or mode is null then raise exception 'unknown alarm mode'; end if;
  perform 1 from flowme_private.tu_alarm_control_v1 where singleton and enabled for share;
  if not found then return; end if;
  if mode='morning' then perform flowme_private.tu_alarm_prune_v1(); end if;
  perform flowme_private.tu_alarm_sweep_v1();
  insert into flowme_private.tu_alarm_log_v1 as old
    (owner_id,device_id,kind,item_key,round_day,start_min,slot_at,fire_at,expires_at,carry_day,state,next_try)
    select d.owner_id,p.alarm_device_id,d.kind,d.item_key,d.round_day,d.start_min,tick,d.fire_at,d.expires_at,
      case when d.is_quiet then d.carry_day end,case when d.is_quiet then 'quiet' else 'queued' end,d.fire_at
    from flowme_private.tu_alarm_due_v1(mode,tick,null) d
    join flowme_private.tu_push_v1 p on p.owner_id=d.owner_id and p.morning
    where (d.kind='morning' or p.alarm_timed_enabled)
      and (d.kind<>'morning' or coalesce(p.last_sent_on,'-infinity'::date)<d.round_day)
      and d.expires_at>statement_timestamp()
    on conflict(owner_id,device_id,kind,item_key,round_day,start_min) do update
    set slot_at=excluded.slot_at,fire_at=excluded.fire_at,expires_at=excluded.expires_at,carry_day=excluded.carry_day,
        state=excluded.state,next_try=excluded.next_try,lease_token=null,lease_until=null,lease_claim=null,legacy=false
    where old.fire_at<>excluded.fire_at and old.state in ('queued','leased','quiet','stale') and old.attempts=0;
  -- 기존 상태가 quiet인 같은 시각은 개인 푸시로 뒤늦게 보내지 않는다.
  select count(*) into ready from (select from flowme_private.tu_alarm_log_v1
            where fire_at<=statement_timestamp() and expires_at>statement_timestamp() and not legacy
              and ((state='queued' and next_try<=statement_timestamp()) or (state='leased' and lease_until<=statement_timestamp()))
            limit 320) due;
  if ready>0 then
    select decrypted_secret into callback_url from vault.decrypted_secrets where name='flowme_morning_push_url';
    select decrypted_secret into callback_token from vault.decrypted_secrets where name='flowme_morning_push_cron_token';
    if callback_url is null or callback_token is null then raise exception 'alarm callback unavailable'; end if;
    calls:=least(8,(ready+31)/32);
    for i in 1..calls loop
      perform net.http_post(url:=callback_url,headers:=jsonb_build_object('Content-Type','application/json',
          'Authorization','Bearer '||callback_token),body:='{"mode":"dispatch"}'::jsonb,timeout_milliseconds:=30000);
    end loop;
  end if;
end
$body$;

-- 예약 시간에 들어온 일만 차지한다. take는 주소와 본문을 반환하지 않는다.
-- r3 규칙 3: claim은 take 호출 하나의 표시다. 그 응답을 잃은 Edge가 같은 claim으로 다시 부르면, 그 claim이 차지해 아직
-- 아무도 보내지 않은 행을 그대로 돌려준다(20초 동안 묶여 있지 않는다). 새 예약이 켜져 있으면 새 행만, 꺼져 있으면
-- 08:00 호환 행(legacy)만 차지한다.
-- r4 원칙 2 (Codex r3): 같은 claim의 take는 claim마다 하나의 잠금을 기다린다. 앞 take가 아직 커밋 전이면 끝날 때까지
-- 기다렸다가 그 행을 돌려주므로, 다시 묻는 take가 SKIP LOCKED로 다른 묶음을 차지하지 않는다.
create function flowme_private.tu_alarm_take_v1(batch_size integer, claim uuid)
returns table (token uuid) language plpgsql volatile security definer set search_path = '' as $body$
declare live boolean;
begin
  if claim is null then return; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('flowme-alarm-take:'||claim::text,0));
  live := flowme_private.tu_alarm_enabled_v1();
  return query select l.lease_token from flowme_private.tu_alarm_log_v1 l
    where l.lease_claim=claim and l.state='leased' and l.lease_until>statement_timestamp();
  if found then return; end if;
  return query
  with take as (
    select l.ctid as tid
    from flowme_private.tu_alarm_log_v1 l
    where l.legacy = not live
      and l.fire_at<=statement_timestamp() and l.expires_at>statement_timestamp()
      and ((l.state='queued' and l.next_try<=statement_timestamp()) or (l.state='leased' and l.lease_until<=statement_timestamp()))
    order by l.expires_at,l.fire_at,l.owner_id,l.device_id,l.kind,l.item_key
    limit least(greatest(coalesce(batch_size,1),1),50) for update of l skip locked
  )
  update flowme_private.tu_alarm_log_v1 l set state='leased',lease_token=gen_random_uuid(),lease_claim=claim,
    lease_until=least(l.expires_at,statement_timestamp()+interval '20 seconds')
  from take where l.ctid=take.tid returning l.lease_token;
end
$body$;

create function flowme_private.tu_alarm_prepare_v1(token uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $body$
declare
  id uuid;
  l flowme_private.tu_alarm_log_v1%rowtype;
  p flowme_private.tu_push_v1%rowtype;
  pr record;
  d record;
  send_time timestamptz;
  live boolean;
begin
  select c.enabled into live from flowme_private.tu_alarm_control_v1 c where c.singleton for share;
  if live is null then return null; end if;
  select b.owner_id into id from flowme_private.tu_alarm_log_v1 b where b.lease_token=token;
  if id is null then return null; end if;
  perform 1 from flowme_private.tu_accounts_v1 a where a.owner_id=id for share;
  select b.* into l from flowme_private.tu_alarm_log_v1 b where b.lease_token=token and b.state='leased' for update;
  if not found or l.lease_until<=clock_timestamp() then return null; end if;
  -- r3 규칙 3: 행을 넣은 경로가 지금 켜진 경로여야 한다(새 예약 ↔ 08:00 호환). 아니면 보내지 않는다.
  if l.legacy = live then
    update flowme_private.tu_alarm_log_v1 set state='stale' where lease_token=token;
    return null;
  end if;
  -- 그날 처리(last_sent_on)는 finish가 발송을 시도한 뒤에만 적는다. 적혀 있으면 이미 시도한 기기다.
  select b.* into p from flowme_private.tu_push_v1 b where b.owner_id=l.owner_id and b.alarm_device_id=l.device_id and b.morning for update;
  if not found or (l.kind<>'morning' and not p.alarm_timed_enabled)
    or (l.kind='morning' and coalesce(p.last_sent_on,'-infinity'::date)>=l.round_day) then
    update flowme_private.tu_alarm_log_v1 set state='stale' where lease_token=token;
    return null;
  end if;
  select x.* into d from flowme_private.tu_alarm_due_v1(case when l.kind='morning' then 'morning' else 'timed' end,l.slot_at,l.owner_id) x
  where x.kind=l.kind and x.round_day=l.round_day and x.item_key=l.item_key and x.start_min=l.start_min and x.fire_at=l.fire_at;
  send_time:=clock_timestamp();
  if not found or send_time<l.fire_at or send_time>=l.expires_at or send_time>=l.lease_until then
    update flowme_private.tu_alarm_log_v1 set state='stale' where lease_token=token;
    return null;
  end if;
  select f.* into pr from flowme_private.tu_accounts_v1 a
    cross join lateral flowme_private.tu_alarm_prefs_v1(a.settings->'notifications') f where a.owner_id=l.owner_id;
  if d.is_quiet or flowme_private.tu_alarm_quiet_v1((send_time at time zone 'Asia/Seoul')::time,pr.quiet,pr.quiet_from,pr.quiet_to) then
    update flowme_private.tu_alarm_log_v1 set state=case when l.kind='morning' then 'stale' else 'quiet' end,
      carry_day=case when l.kind<>'morning' then d.carry_day end where lease_token=token;
    return null;
  end if;
  -- r4 원칙 2: prepare는 행을 차지한 채(leased) 그 기기의 키만 건넨다. 보내는 중 표시와 시도 횟수는 사업자 호출 바로 전의
  -- sending이 적는다. 그 사이 Edge가 멈추면 20초 차지가 끝나 다시 보낸다(아무것도 보내지 않았다).
  update flowme_private.tu_alarm_log_v1 set subscription_version=p.updated_at where lease_token=token;
  return jsonb_build_object('kind',l.kind,'item',l.item_key,'day',l.round_day,'startMin',l.start_min,
    'owner',l.owner_id,'fireAt',l.fire_at,'expiresAt',l.expires_at,'content',d.content,
    'sub',jsonb_build_object('endpoint',p.endpoint,'p256dh',p.p256dh,'auth',p.auth));
end
$body$;

-- r4 원칙 2: 사업자 호출 직전 표시. 이 차지가 아직 유효할 때만 보내는 중(posting)으로 바꾸고 시도 횟수를 센다. 이 답을 못
-- 받은 Edge는 보내지 않고 'unsent'로 되돌린다.
create function flowme_private.tu_alarm_sending_v1(token uuid)
returns boolean language plpgsql volatile security definer set search_path = '' as $body$
begin
  update flowme_private.tu_alarm_log_v1 set state='posting',attempts=attempts+1
  where lease_token=token and state='leased' and lease_until>clock_timestamp() and expires_at>clock_timestamp();
  return found;
end
$body$;

-- r3 규칙 3: 'unsent'는 사업자를 부르지 않은 행이다(Edge가 보내기 전에만 부른다). 유효시간 안이면 바로 다시 줄에 세우고,
-- 보내는 중 표시까지 갔던 행은 시도 횟수를 되돌린다.
-- r4 원칙 2: 아침 요약의 그날 보냄(last_sent_on)은 사업자가 받았을 때('accepted')만 적는다. failed·unsent·unknown은 적지
-- 않는다(원장 행이 같은 날 다시 보내는 것을 막는다).
create function flowme_private.tu_alarm_finish_v1(token uuid, outcome text)
returns boolean language plpgsql volatile security definer set search_path = '' as $body$
declare
  l flowme_private.tu_alarm_log_v1%rowtype;
  next_state text;
begin
  if outcome is null or outcome not in ('accepted','gone','retry','failed','unknown','unsent') then return false; end if;
  select b.* into l from flowme_private.tu_alarm_log_v1 b where b.lease_token=token
    and b.state in ('leased','posting','unknown') for update;
  if not found then return false; end if;
  if outcome='unsent' then
    update flowme_private.tu_alarm_log_v1 set state=case when clock_timestamp()<l.expires_at then 'queued' else 'stale' end,
      attempts=case when l.state='leased' then attempts else greatest(attempts-1,0) end,
      next_try=clock_timestamp(),lease_token=null,lease_until=null,lease_claim=null
    where lease_token=token;
    return true;
  end if;
  -- 보내는 중 표시가 없는 행은 사업자를 부르기 전이다: 다시는 보낼 수 없는 구독(failed)으로만 닫는다.
  if l.state='leased' and outcome<>'failed' then return false; end if;
  if outcome='gone' then
    delete from flowme_private.tu_push_v1 where owner_id=l.owner_id and alarm_device_id=l.device_id
      and updated_at=l.subscription_version;
  end if;
  next_state:=case when outcome='retry' and l.state='posting' and l.attempts<2 and clock_timestamp()+interval '30 seconds'<l.expires_at
                   then 'queued' when outcome='retry' then 'failed' else outcome end;
  update flowme_private.tu_alarm_log_v1 set state=next_state,
    next_try=clock_timestamp()+interval '30 seconds',lease_token=null,lease_until=null,lease_claim=null where lease_token=token;
  if l.kind='morning' and next_state='accepted' then
    update flowme_private.tu_push_v1 set last_sent_on=l.round_day
    where owner_id=l.owner_id and alarm_device_id=l.device_id and coalesce(last_sent_on,'-infinity'::date)<l.round_day;
  end if;
  return true;
end
$body$;
create function flowme_private.tu_alarm_test_gone_v1(actor uuid, device uuid, version timestamptz)
returns void language sql volatile security definer set search_path = '' as $body$
  delete from flowme_private.tu_push_v1 where owner_id=actor and alarm_device_id=device and updated_at=version
$body$;
create function flowme_private.tu_alarm_enabled_v1()
returns boolean language sql stable security definer set search_path = '' as $body$
  select coalesce((select enabled from flowme_private.tu_alarm_control_v1 where singleton),false)
$body$;
-- 구 예약(08:00 daily)으로 운영할 때(전환 전, 90 1부 뒤)의 아침 요약. N2만 켠 기기나 다른 아침 시각을 고른 사용자를
-- 08시에 깨우지 않는다(08:00을 고른 계정만).
-- r3 규칙 3 (Codex r2 P0-2): 그날 처리를 먼저 적던 claim 대신, 대상 기기를 원장에 legacy 행으로 넣고 새 예약과 같은
-- take → prepare → 발송 → finish로 보낸다. 기기의 그날 처리(last_sent_on)는 finish가 발송을 시도한 뒤에만 적는다.
-- 08:00~08:05에만 넣고, 같은 아침의 두 번째 호출은 새로 넣지 않고(충돌 무시) 아직 보내지 않은 행을 이어서 보낸다.
-- 아직 한 번도 보내지 않고 닫힌(stale) 행은 다시 줄에 세운다. 요약 집계는 새 예약과 같은 tu_alarm_summary_v1이라
-- 쉬는 Flow의 하위 할 일을 세지 않는다(r2 P1-5). 11/23 함수(tu_morning_claim_v1)는 바꾸지 않는다.
-- r4 원칙 2 (Codex r3 P0-2): 부를 때마다 오늘 아직 끝나지 않은 08:00 행(줄에 섰거나, 차지됐거나, 보내는 중)의 수(left)와
-- 다음 차례까지 남은 시간(waitMs)을 돌려준다. daily는 이것이 0이 될 때까지(08:05, 호출 한도 안에서) 다시 보내고, 남으면
-- 200이 아닌 답으로 드러낸다. 새 예약이 켜져 있으면 넣지도 세지도 않는다.
create function flowme_private.tu_alarm_legacy_enqueue_v1(today date)
returns jsonb language plpgsql volatile security definer set search_path = '' as $body$
declare
  here timestamp := statement_timestamp() at time zone 'Asia/Seoul';
  slot timestamptz := (today+time '08:00') at time zone 'Asia/Seoul';
  added integer := 0;
begin
  perform 1 from flowme_private.tu_alarm_control_v1 where singleton and not enabled for share;
  if not found then return '{"added":0,"left":0,"waitMs":0}'::jsonb; end if;
  if today is distinct from here::date or here::time<time '08:00' or here::time>=time '08:05' then
    return flowme_private.tu_alarm_legacy_left_v1(today,0);
  end if;
  perform flowme_private.tu_alarm_prune_v1();
  perform flowme_private.tu_alarm_sweep_v1();
  insert into flowme_private.tu_alarm_log_v1 as old
    (owner_id,device_id,kind,item_key,round_day,start_min,slot_at,fire_at,expires_at,carry_day,state,next_try,legacy)
    select d.owner_id,p.alarm_device_id,d.kind,d.item_key,d.round_day,d.start_min,slot,d.fire_at,d.expires_at,null,'queued',
      d.fire_at,true
    from flowme_private.tu_alarm_due_v1('morning',slot,null) d
    join flowme_private.tu_accounts_v1 a on a.owner_id=d.owner_id
    cross join lateral flowme_private.tu_alarm_prefs_v1(a.settings->'notifications') f
    join flowme_private.tu_push_v1 p on p.owner_id=d.owner_id and p.morning
    where f.morning_time=time '08:00' and d.round_day=today and d.expires_at>statement_timestamp()
      and coalesce(p.last_sent_on,'-infinity'::date)<today
    on conflict(owner_id,device_id,kind,item_key,round_day,start_min) do update
    set slot_at=excluded.slot_at,fire_at=excluded.fire_at,expires_at=excluded.expires_at,state='queued',
        next_try=excluded.next_try,legacy=true,lease_token=null,lease_until=null,lease_claim=null
    where old.state='stale' and old.attempts=0;
  get diagnostics added = row_count;
  return flowme_private.tu_alarm_legacy_left_v1(today,added);
end
$body$;
-- r4 원칙 2: 오늘 08:00 호환 행 중 아직 끝나지 않은 수와 다음 차례(줄은 next_try, 차지는 lease_until, 보내는 중은 유효시간 끝)까지의 시간.
create function flowme_private.tu_alarm_legacy_left_v1(today date, added integer)
returns jsonb language sql stable security invoker set search_path = '' as $body$
  select jsonb_build_object('added',added,'left',count(*),'waitMs',coalesce(greatest(0,ceil(extract(epoch from
      min(case l.state when 'queued' then l.next_try when 'leased' then l.lease_until else l.expires_at end)-statement_timestamp())*1000)),0)::bigint)
  from flowme_private.tu_alarm_log_v1 l
  where l.legacy and l.kind='morning' and l.round_day=today and l.state in ('queued','leased','posting')
    and l.expires_at>statement_timestamp()
$body$;
create function public.flowme_tu_alarm_legacy_enqueue_v1(today date)
returns jsonb language sql volatile security invoker set search_path = '' as $body$
  select flowme_private.tu_alarm_legacy_enqueue_v1(today)
$body$;
create function public.flowme_tu_alarm_sending_v1(token uuid)
returns boolean language sql volatile security invoker set search_path = '' as $body$
  select flowme_private.tu_alarm_sending_v1(token)
$body$;
create function public.flowme_tu_alarm_take_v1(batch_size integer, claim uuid)
returns table(token uuid) language sql volatile security invoker set search_path = '' as $body$
  select * from flowme_private.tu_alarm_take_v1(batch_size,claim)
$body$;
create function public.flowme_tu_alarm_prepare_v1(token uuid)
returns jsonb language sql volatile security invoker set search_path = '' as $body$
  select flowme_private.tu_alarm_prepare_v1(token)
$body$;
create function public.flowme_tu_alarm_finish_v1(token uuid, outcome text)
returns boolean language sql volatile security invoker set search_path = '' as $body$
  select flowme_private.tu_alarm_finish_v1(token,outcome)
$body$;
create function public.flowme_tu_alarm_test_gone_v1(actor uuid,device uuid,version timestamptz)
returns void language sql volatile security invoker set search_path = '' as $body$
  select flowme_private.tu_alarm_test_gone_v1(actor,device,version)
$body$;
create function public.flowme_tu_alarm_enabled_v1()
returns boolean language sql stable security invoker set search_path = '' as $body$
  select flowme_private.tu_alarm_enabled_v1()
$body$;

-- 운영자만 호출하는 전환. 이름이 같은 타 작업을 덮어쓰지 않도록 명령·작업자·DB·주기를 확인.
-- r3 (Codex r2 추가 6): 켜기는 KST 00:00~05:50에만. 고를 수 있는 가장 이른 아침 요약(06:00)보다 먼저 켜야, 새 예약이
-- 직전 5분만 보는 첫날에도 그날 요약을 놓치지 않는다. 전환 전에는 시작 전 알림(N2)을 약속하지 않으므로 N2는 잃는 것이 없다.
-- r4 원칙 8 (Codex r3 추가 6): 예전 화면이 저장한 06:00 전 시각(04:30 등)은 켠 시각(enabled_at)에 그날 한 번 보낸다
-- (tu_alarm_due_v1). 이미 켜져 있을 때의 다시 부르기는 아무것도 바꾸지 않는다 — 처음 켠 시각이 그날의 따라잡기를 정했다.
-- 끈 뒤 다시 켜면 새 시각부터 같은 규칙이다(그날 이미 받은 기기는 받지 않는다).
create function flowme_private.tu_alarm_switch_v1(turn_on boolean)
returns void language plpgsql volatile security invoker set search_path = '' as $body$
declare
  cfg flowme_private.tu_alarm_control_v1%rowtype;
  morning_job cron.job%rowtype;
  timed_job cron.job%rowtype;
  morning_cmd constant text := 'select flowme_private.tu_alarm_tick_v1(''morning'');';
  timed_cmd constant text := 'select flowme_private.tu_alarm_tick_v1(''timed'');';
  base_hash constant text := '1f43cd1459ef24d0cb5765a04ebd6ecc';
  here time := (statement_timestamp() at time zone 'Asia/Seoul')::time;
begin
  if turn_on is null then raise exception 'specify on or off'; end if;
  select * into strict cfg from flowme_private.tu_alarm_control_v1 where singleton for update;
  select * into strict morning_job from cron.job where jobname='flowme-morning-push';
  select * into timed_job from cron.job where jobname='flowme-timed-push';
  if morning_job.database<>current_database() or morning_job.username<>current_user or not morning_job.active
     or coalesce(current_setting('cron.timezone',true),'GMT') not in ('GMT','UTC','Etc/UTC') then
    raise exception 'HOLD: verify original job, timezone and operator';
  end if;
  if cfg.enabled then
    if morning_job.jobid is distinct from cfg.old_job_id or morning_job.schedule<>'*/5 * * * *'
       or morning_job.command<>morning_cmd or timed_job.jobid is null or timed_job.command<>timed_cmd
       or timed_job.schedule<>'* * * * *' or not timed_job.active or timed_job.database<>current_database()
       or timed_job.username<>current_user or md5(replace(cfg.old_command,chr(13),'')) is distinct from base_hash then
      raise exception 'HOLD: managed job drift';
    end if;
    if turn_on then return; end if;
    perform cron.unschedule(timed_job.jobid);
    perform cron.alter_job(morning_job.jobid,schedule:='0 23 * * *',command:=cfg.old_command);
    update flowme_private.tu_alarm_control_v1 set enabled=false where singleton;
    update flowme_private.tu_alarm_log_v1 set state='stale',lease_token=null,lease_until=null,lease_claim=null
    where state in ('queued','leased');
  else
    if morning_job.schedule<>'0 23 * * *' or md5(replace(morning_job.command,chr(13),''))<>base_hash
       or timed_job.jobid is not null then raise exception 'HOLD: original job drift or timed name already in use'; end if;
    if not turn_on then return; end if;
    if here>=time '05:50' then raise exception 'HOLD: turn on between 00:00 and 05:50 KST'; end if;
    update flowme_private.tu_alarm_control_v1 set old_job_id=morning_job.jobid,old_command=morning_job.command,enabled=true,
      enabled_at=statement_timestamp() where singleton;
    perform cron.alter_job(morning_job.jobid,schedule:='*/5 * * * *',command:=morning_cmd);
    perform cron.schedule('flowme-timed-push','* * * * *',timed_cmd);
  end if;
end
$body$;

-- 이 파일에서 만든 함수에만 기본 권한 해제. 01의 별도 함수는 01에서 이미 회수한다.
do $acl$
declare fn regprocedure;
begin
  foreach fn in array array[
    'flowme_private.tu_alarm_device_generation_v1()'::regprocedure,
    'flowme_private.tu_alarm_prefs_v1(jsonb)','flowme_private.tu_alarm_quiet_v1(time,boolean,time,time)',
    'flowme_private.tu_alarm_folder_live_v1(uuid,text)','flowme_private.tu_alarm_parents_live_v1(uuid,text,text)',
    'flowme_private.tu_alarm_items_v1(uuid,date,date,time)','flowme_private.tu_alarm_summary_v1(uuid,date)',
    'flowme_private.tu_alarm_due_v1(text,timestamptz,uuid)','flowme_private.tu_alarm_tick_v1(text)',
    'flowme_private.tu_alarm_prune_v1()','public.flowme_tu_alarm_prune_v1()','flowme_private.tu_alarm_sweep_v1()',
    'flowme_private.tu_alarm_switch_v1(boolean)','flowme_private.tu_alarm_device_v1(text,jsonb)',
    'flowme_private.tu_alarm_take_v1(integer,uuid)','flowme_private.tu_alarm_prepare_v1(uuid)',
    'flowme_private.tu_alarm_finish_v1(uuid,text)','flowme_private.tu_alarm_test_gone_v1(uuid,uuid,timestamptz)',
    'flowme_private.tu_alarm_enabled_v1()','public.flowme_tu_alarm_device_v1(text,jsonb)',
    'public.flowme_tu_alarm_take_v1(integer,uuid)','public.flowme_tu_alarm_prepare_v1(uuid)',
    'public.flowme_tu_alarm_finish_v1(uuid,text)','public.flowme_tu_alarm_test_gone_v1(uuid,uuid,timestamptz)',
    'public.flowme_tu_alarm_enabled_v1()','flowme_private.tu_alarm_legacy_enqueue_v1(date)',
    'public.flowme_tu_alarm_legacy_enqueue_v1(date)','flowme_private.tu_alarm_legacy_left_v1(date,integer)',
    'flowme_private.tu_alarm_sending_v1(uuid)','public.flowme_tu_alarm_sending_v1(uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role',fn);
  end loop;
end
$acl$;
grant execute on function flowme_private.tu_alarm_device_v1(text,jsonb),public.flowme_tu_alarm_device_v1(text,jsonb) to authenticated;
grant execute on function flowme_private.tu_alarm_take_v1(integer,uuid),public.flowme_tu_alarm_take_v1(integer,uuid),
  flowme_private.tu_alarm_prepare_v1(uuid),public.flowme_tu_alarm_prepare_v1(uuid),
  flowme_private.tu_alarm_sending_v1(uuid),public.flowme_tu_alarm_sending_v1(uuid),
  flowme_private.tu_alarm_finish_v1(uuid,text),public.flowme_tu_alarm_finish_v1(uuid,text),
  flowme_private.tu_alarm_test_gone_v1(uuid,uuid,timestamptz),public.flowme_tu_alarm_test_gone_v1(uuid,uuid,timestamptz),
  flowme_private.tu_alarm_enabled_v1(),public.flowme_tu_alarm_enabled_v1(),
  flowme_private.tu_alarm_prune_v1(),public.flowme_tu_alarm_prune_v1(),
  flowme_private.tu_alarm_legacy_enqueue_v1(date),public.flowme_tu_alarm_legacy_enqueue_v1(date) to service_role;

-- r3 규칙 6: 바꾼 11/23 두 함수의 본문 지문(권한은 create or replace가 유지한다).
do $push_check$
begin
  if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid=to_regprocedure('flowme_private.tu_push_remove_v1(text)'))
       is distinct from '473a36186cac836ba5666cec281963f4'
     or (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid=to_regprocedure('flowme_private.tu_push_drop_v1(jsonb)'))
       is distinct from 'af4a41bc6e443a95826654fc58f57997' then
    raise exception 'HOLD: push function drift';
  end if;
end
$push_check$;

notify pgrst,'reload schema';
commit;
-- 배포·승인·기존 daily 요청 배출·80 검증 뒤, 위와 다른 트랜잭션에서 운영자가 선택한다.
-- 활성화 (r3: KST 00:00~05:50에만): select flowme_private.tu_alarm_switch_v1(true);
-- 운영 복귀(데이터 보존): select flowme_private.tu_alarm_switch_v1(false);




