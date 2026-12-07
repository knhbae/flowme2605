-- FlowMe 시각 알림 1단계 (N1 아침 시각 + N2 시작 전, 12/7 승인). 되돌리기: 1부 운영 복귀(데이터 보존), 2부 선택적 철거.
-- 출처: Codex 설계 초안 sql-drafts/alarm-n1n2 (설계 codex-alarm-n1n2-design-20261207-0046). 적용·예약 전환은 운영자(총괄)가 한다.
-- 설계 초안. DB 실행 NOT_RUN. 1부는 서비스 복귀, 2부는 승인된 물리 철거다.
-- 먼저 앱의 새 쓰기/로컬 대기 요청을 정리하고 호환 Edge를 유지한다. 각 부를 따로 실행할 수 있다.
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $stop$
declare m text;
begin
  if to_regprocedure('flowme_private.tu_alarm_switch_v1(boolean)') is not null then
    select md5(replace(prosrc,chr(13),'')) into m from pg_proc where oid=to_regprocedure('flowme_private.tu_alarm_switch_v1(boolean)');
    if m is distinct from '7fc7d10d07f546a22bd74588d2dbfce6' then raise exception 'HOLD: switch drift'; end if;
    perform flowme_private.tu_alarm_switch_v1(false);
  end if;
end
$stop$;
commit;
-- 여기까지면 기존 UTC 23시 한 작업으로 돌아간다. 이미 푸시 서비스에 넘어간 요청은 취소할 수 없다.
-- 원장을 유지하는 동안 호환 Edge는 기존 daily 진입에서 prune을 호출한다. 80의 PASS_LEGACY_SCHEDULE로 대조.

begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
-- 배포 원복만 원하면 2부 전체를 실행하지 않는다. 최근 기록/기기 동의를 폐기하도록 별도 승인받은 경우에만
-- 다음 설정을 이 트랜잭션에서 명시한다. 보통은 호환 스키마를 두고 원장 보존 기간을 마친다.
-- set local flowme.alarm_drop_live_state='on';

do $verify_before_removal$
declare r record; actual text; has_03 boolean := to_regclass('flowme_private.tu_alarm_control_v1') is not null;
begin
  -- r2 (item 6 결합): 철거를 시작하기 전에 먼저 멈춘다(아래 restore_erase_guard와 같은 조건).
  if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid=to_regprocedure('flowme_private.tu_account_clear_v1()'))
     = 'cc4eb79b093e8570ee0561474e17771d' then
    raise exception 'HOLD: item 6 (20261207130000, tu_anchor_series_v1) is applied on top of the alarm in tu_account_clear_v1(); roll back item 6 first so this function is dc133fcfb20ccf9932efb49178136188 again, then rerun part 2';
  end if;
  for r in select * from (values
      ('flowme_private.tu_alarm_lunar_v1(integer,integer,integer,boolean)','34a561015dceb8bbd6ba551288f1d08a'),
      ('flowme_private.tu_alarm_month_day_v1(jsonb,date)','f3c633927d4c0db053dc88a168189396'),
      ('flowme_private.tu_alarm_day_check_v1(uuid,jsonb,date,boolean)','77095afb906675c4901f420fbaa54476'),
      ('flowme_private.tu_alarm_matches_v1(uuid,jsonb,date)','9b48e80aa0e5c982d2fd76d45d6f1813'),
      ('flowme_private.tu_alarm_rounds_v1(uuid,date,date)','c599367415128f6fd2ea4fca6393f50c'),
      ('flowme_private.tu_alarm_device_generation_v1()','6592a0ceda9a0d05d83352fa98cf764b'),
      ('flowme_private.tu_alarm_prefs_v1(jsonb)','5eaf4b7d41477645a60f1532be127d10'),
      ('flowme_private.tu_alarm_quiet_v1(time,boolean,time,time)','36a0f25f5a590d3687937ad47c754e24'),
      ('flowme_private.tu_alarm_folder_live_v1(uuid,text)','a9a151baf7ec68e115c72c71b6f1fcd3'),
      ('flowme_private.tu_alarm_parents_live_v1(uuid,text,text)','4207332636b0ed5441ea8a69b9fa4492'),
      ('flowme_private.tu_alarm_items_v1(uuid,date,date,time)','24743c50322ba5f6c998302c539f5803'),
      ('flowme_private.tu_alarm_summary_v1(uuid,date)','dd58e0e53aad55cfc37f7ebf010d3b0f'),
      ('flowme_private.tu_alarm_due_v1(text,timestamptz,uuid)','edb406534554fd3c7406ed917769984b'),
      ('flowme_private.tu_alarm_device_v1(text,jsonb)','c4d835dc42d4cc9f296783a3bfc4088a'),
      ('public.flowme_tu_alarm_device_v1(text,jsonb)','d603ceb8e1169a3cafaa9fa601e92ea9'),
      ('flowme_private.tu_alarm_prune_v1()','ff0d37292cf56833b4bfd6322282e8fe'),
      ('public.flowme_tu_alarm_prune_v1()','25e6bf7b6a41d9160a80b300d7dad53d'),
      ('flowme_private.tu_alarm_tick_v1(text)','1baee85047a5e35964f193cac12539d9'),
      ('flowme_private.tu_alarm_take_v1(integer)','ed36b1c1afe8ee8dd404e69c3a521520'),
      ('flowme_private.tu_alarm_prepare_v1(uuid)','28aa76f8fe3ba49b570ea266ac7a5d57'),
      ('flowme_private.tu_alarm_finish_v1(uuid,text)','23fbbf83616cbaae899e2191649daa65'),
      ('flowme_private.tu_alarm_test_gone_v1(uuid,uuid,timestamptz)','7e345370b6c9a379936670b56df93ce2'),
      ('flowme_private.tu_alarm_enabled_v1()','1874b68a3a8c7f8603357694eb6cb89b'),
      ('flowme_private.tu_alarm_legacy_claim_v1(date)','4dffa8b4293e24173dae1227768316b7'),
      ('public.flowme_tu_alarm_legacy_claim_v1(date)','d0b82dbae9d5edf4362e1be40ebd10fb'),
      ('public.flowme_tu_alarm_take_v1(integer)','e1e0562db9b800fc9a3ead5280e8f254'),
      ('public.flowme_tu_alarm_prepare_v1(uuid)','6ec827bbbe2bb69175317911c82e37dd'),
      ('public.flowme_tu_alarm_finish_v1(uuid,text)','f9011533af9ca5037ff4fe72161a6e5d'),
      ('public.flowme_tu_alarm_test_gone_v1(uuid,uuid,timestamptz)','0270f29f3fec99feef05781e24a3569a'),
      ('public.flowme_tu_alarm_enabled_v1()','db755fddaf4f54ac638c76e1ed89505a'),
      ('flowme_private.tu_alarm_switch_v1(boolean)','7fc7d10d07f546a22bd74588d2dbfce6')
  ) x(sig,digest) loop
    if to_regprocedure(r.sig) is not null then
      select md5(replace(prosrc,chr(13),'')) into actual from pg_proc where oid=to_regprocedure(r.sig);
      if actual is distinct from r.digest then raise exception 'HOLD: function drift %',r.sig; end if;
    end if;
  end loop;
  if has_03 then
    perform 1 from flowme_private.tu_alarm_control_v1 where singleton and not enabled for update;
    if not found or exists(select from cron.job where jobname='flowme-timed-push')
       or (select count(*) from cron.job where jobname='flowme-morning-push' and active
           and database=current_database() and username=current_user and schedule='0 23 * * *'
           and md5(replace(command,chr(13),''))='1f43cd1459ef24d0cb5765a04ebd6ecc')<>1 then
      raise exception 'HOLD: finish schedule rollback first';
    end if;
    -- 진행 중인 실제 HTTP 응답을 받을 시간을 준 뒤에만 DB 흔적을 없앤다.
    if exists(select from flowme_private.tu_alarm_log_v1 where state='posting' and expires_at+interval '30 seconds'>clock_timestamp()) then
      raise exception 'HOLD: in-flight sender';
    end if;
    if current_setting('flowme.alarm_drop_live_state',true) is distinct from 'on' and
      (exists(select from flowme_private.tu_alarm_log_v1 where created_at>=statement_timestamp()-interval '30 days')
       or exists(select from flowme_private.tu_push_v1 where alarm_timed_enabled)) then
      raise exception 'HOLD: delivery history or device consent exists; service rollback in part 1 is sufficient';
    end if;
  elsif to_regclass('flowme_private.tu_alarm_log_v1') is not null or
        exists(select from pg_attribute where attrelid='flowme_private.tu_push_v1'::regclass
               and attname in ('alarm_device_id','alarm_timed_enabled') and not attisdropped) then
    raise exception 'HOLD: partial dispatch objects do not match an atomic migration';
  end if;
end
$verify_before_removal$;

-- 02를 되돌리기 전에 (r2, Codex P1-4): 앱을 ALARM_ONCE_WRITE=false 빌드로 먼저 바꾼다. 그 빌드는 기기에 남은 '이번 차례만
-- 알리지 않기' 명령을 보내지 않고 기다리게 둔다(다른 저장은 계속 간다). 이미 배정되어 응답을 기다리던 배치는 같은 내용으로
-- 다시 가므로, 바꾼 뒤 한동안(사용자가 앱을 한 번 열 시간) 기다린 다음 이 부분을 실행한다. 그 뒤 도착한 배치는 TU001 shape로
-- 거절되어 기기의 보류 목록에 남는다(데이터는 기기에 있고 서버 값은 바뀌지 않는다).
-- 02의 여섯 표식 사이만 제거한다. 원문 MD5가 맞기 전에는 복구 정의를 실행하지 않는다.
do $restore_writer$
declare
  f oid := 'flowme_private.tu_dispatch_stage3(jsonb,jsonb)'::regprocedure;
  orig text; body text; def text; i integer; j integer; k integer;
  begin_mark text := E'/* FLOWME-ALARM-02-BEGIN */\n';
  end_mark text := E'/* FLOWME-ALARM-02-END */\n';
  base_hash text := '25dd38209b311797ba0020bc5760665c';
begin
  select replace(prosrc,chr(13),''),replace(pg_get_functiondef(f),chr(13),'') into strict orig,def from pg_proc where oid=f;
  if md5(orig)=base_hash then return; end if;
  if md5(orig)<>'98ef1ae8f1a75254be08f97582875fa6' then raise exception 'HOLD: writer drift'; end if;
  body:=orig;
  for k in 1..6 loop
    i:=strpos(body,begin_mark);
    j:=strpos(substr(body,i+length(begin_mark)),end_mark);
    if i=0 or j=0 then raise exception 'HOLD: writer markers'; end if;
    body:=substr(body,1,i-1)||substr(body,i+length(begin_mark)+j-1+length(end_mark));
  end loop;
  i:=strpos(def,orig);
  if md5(body)<>base_hash or i=0 or strpos(substr(def,i+1),orig)>0 then raise exception 'HOLD: writer restoration mismatch'; end if;
  execute replace(def,orig,body);
  if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid=f) is distinct from base_hash then
    raise exception 'HOLD: writer after rollback';
  end if;
end
$restore_writer$;

-- r2 (item 6 결합): item 6(20261207130000)이 같은 목록에 'tu_anchor_series_v1'을 넣은 상태(cc4eb79b…)면 여기서 멈춘다.
-- item 6을 먼저 되돌려 이 함수가 dc133fcf…(알림만)로 돌아온 뒤 2부를 다시 실행한다. 알림 항목이 이미 빠진 본문
-- (기준 2d59b4fa… 또는 item 6만 645453af…)은 할 일이 없다.
do $restore_erase_guard$
declare
  f oid := 'flowme_private.tu_account_clear_v1()'::regprocedure;
  def text; current_hash text; old_end text := '''tu_record_notes_v1'',''tu_time_blocks_v1''';
  new_end text := old_end||',''tu_alarm_log_v1''';
begin
  select md5(replace(prosrc,chr(13),'')),pg_get_functiondef(f) into strict current_hash,def from pg_proc where oid=f;
  if current_hash='2d59b4fad4cf3330c85e4b3e1646c485' then return; end if;
  if current_hash='645453af51ad52c144485fba3aa76e07' then
    raise notice 'account guard: the alarm entry is already gone; item 6 (tu_anchor_series_v1) stays';
    return;
  end if;
  if current_hash='cc4eb79b093e8570ee0561474e17771d' then
    raise exception 'HOLD: item 6 (20261207130000, tu_anchor_series_v1) is applied on top of the alarm in tu_account_clear_v1(); roll back item 6 first so this function is dc133fcfb20ccf9932efb49178136188 again, then rerun part 2';
  end if;
  if current_hash<>'dc133fcfb20ccf9932efb49178136188'
     or (length(def)-length(replace(def,new_end,'')))/length(new_end)<>2 then raise exception 'HOLD: account guard drift'; end if;
  execute replace(def,new_end,old_end);
  if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid=f) is distinct from '2d59b4fad4cf3330c85e4b3e1646c485' then
    raise exception 'HOLD: account guard after rollback';
  end if;
end
$restore_erase_guard$;

-- 공개 진입부터 의존 순서로 철거한다. CASCADE를 사용하지 않아 새 의존자가 있으면 이 트랜잭션이 중단된다.
drop function if exists public.flowme_tu_alarm_device_v1(text,jsonb), public.flowme_tu_alarm_take_v1(integer),
  public.flowme_tu_alarm_legacy_claim_v1(date),
  public.flowme_tu_alarm_prepare_v1(uuid), public.flowme_tu_alarm_finish_v1(uuid,text),
  public.flowme_tu_alarm_test_gone_v1(uuid,uuid,timestamptz), public.flowme_tu_alarm_enabled_v1(), public.flowme_tu_alarm_prune_v1();
drop function if exists flowme_private.tu_alarm_switch_v1(boolean), flowme_private.tu_alarm_tick_v1(text);
drop function if exists flowme_private.tu_alarm_prepare_v1(uuid), flowme_private.tu_alarm_take_v1(integer),
  flowme_private.tu_alarm_legacy_claim_v1(date),
  flowme_private.tu_alarm_finish_v1(uuid,text), flowme_private.tu_alarm_test_gone_v1(uuid,uuid,timestamptz),
  flowme_private.tu_alarm_device_v1(text,jsonb), flowme_private.tu_alarm_enabled_v1(), flowme_private.tu_alarm_prune_v1();
drop function if exists flowme_private.tu_alarm_due_v1(text,timestamptz,uuid);
drop function if exists flowme_private.tu_alarm_summary_v1(uuid,date);
drop function if exists flowme_private.tu_alarm_items_v1(uuid,date,date,time);
drop function if exists flowme_private.tu_alarm_folder_live_v1(uuid,text), flowme_private.tu_alarm_parents_live_v1(uuid,text,text),
  flowme_private.tu_alarm_prefs_v1(jsonb), flowme_private.tu_alarm_quiet_v1(time,boolean,time,time);
drop trigger if exists tu_alarm_device_generation_v1 on flowme_private.tu_push_v1;
drop function if exists flowme_private.tu_alarm_device_generation_v1();
drop index if exists flowme_private.tu_alarm_task_clock_ix_v1, flowme_private.tu_alarm_template_clock_ix_v1,
  flowme_private.tu_alarm_override_clock_ix_v1;
drop table if exists flowme_private.tu_alarm_log_v1, flowme_private.tu_alarm_control_v1;
alter table flowme_private.tu_push_v1 drop constraint if exists tu_push_alarm_device_unique_v1,
  drop column if exists alarm_timed_enabled, drop column if exists alarm_device_id;
drop function if exists flowme_private.tu_alarm_rounds_v1(uuid,date,date);
drop function if exists flowme_private.tu_alarm_matches_v1(uuid,jsonb,date);
drop function if exists flowme_private.tu_alarm_day_check_v1(uuid,jsonb,date,boolean);
drop function if exists flowme_private.tu_alarm_month_day_v1(jsonb,date);
drop function if exists flowme_private.tu_alarm_lunar_v1(integer,integer,integer,boolean);
drop index if exists flowme_private.tu_alarm_round_done_ix_v1, flowme_private.tu_alarm_occ_day_ix_v1;
-- 저장한 할 일·계정 설정·구독 행·회차 ext·진행 기록은 지우지 않는다. 구버전은 알림 확장 키를 무시한다.
notify pgrst,'reload schema';
commit;
-- 2부 성공 후 00을 다시 읽어 이전 함수 지문, 새 객체 부재와 단일 일일 예약을 확인한다.

