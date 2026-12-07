-- FlowMe 시각 알림 1단계 (N1 아침 시각 + N2 시작 전, 12/7 승인). 되돌리기: 1부 운영 복귀(데이터 보존), 2부 선택적 철거.
-- 출처: Codex 설계 초안 sql-drafts/alarm-n1n2 (설계 codex-alarm-n1n2-design-20261207-0046). 적용·예약 전환은 운영자(총괄)가 한다.
-- 설계 초안. DB 실행 NOT_RUN. 1부는 서비스 복귀, 2부는 승인된 물리 철거다.
-- r3 규칙 2 (Codex r2 P1-4): 되돌리기는 "한동안 기다리기"에 기대지 않는다. 02(쓰기 함수의 '이번 차례만 알리지 않기')는
-- 철거하지 않고 남긴다. 기기에 남은 명령이 언제 도착해도 같은 규칙으로 처리되고, 옛 앱은 이 값을 보내지 않는다. 앱의
-- 되돌리기는 ALARM_ONCE_WRITE=false 빌드(화면에서 스위치만 숨김)다. 02가 쓰는 01의 판정 함수(matches·day_check·
-- month_day·lunar)와 두 색인도 남긴다. 2부는 03 전체와 01의 tu_alarm_rounds_v1만 지운다.
-- r3 규칙 6: 03이 강화한 11/23 tu_push_remove_v1·tu_push_drop_v1은 되돌리지 않는다(03의 열을 쓰지 않는다).
-- r4 원칙 3 (Codex r3 P1-4): 앱 되돌리기 순서는 "스위치 OFF(이 파일 1부) → 기기 outbox 비움 확인 → 앱 되돌리기"다.
-- 알림 앱(notify_off를 보내는 빌드) 뒤로 옛 앱(336a1276 등)으로 바로 되돌리는 것은 지원하지 않는다. 옛 앱은 기기에 남은
-- notify_off 명령을 모양 오류로 보류하고, 옛 라우트는 이미 보낸 묶음을 invalid로 바꾼다. 되돌릴 앱은 ALARM_ONCE_WRITE=false
-- 빌드(같은 wire를 읽고 보낼 수 있고, 화면에서 스위치만 숨김)이고, 옛 앱은 outbox가 빈 것을 확인한 뒤에만 배포한다.
-- 다시 설치는 아래 2부 끝의 순서를 따른다(r4 원칙 9).
-- r4 원칙 2: 새 Edge(morning-push)는 03이 없으면(상태 RPC 404) 아무것도 보내지 않는다(503 not-installed, 11/23 claim으로
-- 돌아가지 않는다). 2부(물리 철거)를 하려면 그 전에 Edge를 11/23 판으로 되돌린다. 1부만 할 때는 새 Edge를 둔다.
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $stop$
declare m text;
begin
  if to_regprocedure('flowme_private.tu_alarm_switch_v1(boolean)') is not null then
    select md5(replace(prosrc,chr(13),'')) into m from pg_proc where oid=to_regprocedure('flowme_private.tu_alarm_switch_v1(boolean)');
    if m is distinct from '63284efdff4cd4a0071a37c72da688f3' then raise exception 'HOLD: switch drift'; end if;
    perform flowme_private.tu_alarm_switch_v1(false);
  end if;
end
$stop$;
commit;
-- 여기까지면 기존 UTC 23시 한 작업으로 돌아간다. 이미 푸시 서비스에 넘어간 요청은 취소할 수 없다.
-- 원장을 유지하는 동안 08:00 호환 경로(Edge daily → tu_alarm_legacy_enqueue_v1)가 원장으로 보내고 하루 한 번 정리한다.
-- 80의 PASS_LEGACY_SCHEDULE로 대조.

begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
-- 배포 원복만 원하면 2부 전체를 실행하지 않는다. 최근 기록/기기 동의를 폐기하도록 별도 승인받은 경우에만
-- 다음 설정을 이 트랜잭션에서 명시한다. 보통은 호환 스키마를 두고 원장 보존 기간을 마친다.
-- set local flowme.alarm_drop_live_state='on';

do $verify_before_removal$
declare r record; actual text; has_03 boolean := to_regclass('flowme_private.tu_alarm_control_v1') is not null; push_now text[];
begin
  -- r2·r3 (item 6, Codex r2 추가 5): item 6(20261207130000)이 있으면 — 알림 위(cc4eb79b…)든 단독(645453af…)이든 —
  -- 아무것도 지우기 전에 멈춘다. item 6을 먼저 되돌려 이 함수가 dc133fcf…(알림만) 또는 2d59b4fa…(기준)로 돌아온 뒤
  -- 2부를 다시 실행한다.
  if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid=to_regprocedure('flowme_private.tu_account_clear_v1()'))
     in ('cc4eb79b093e8570ee0561474e17771d','645453af51ad52c144485fba3aa76e07') then
    raise exception 'HOLD: item 6 (20261207130000, tu_anchor_series_v1) is applied in tu_account_clear_v1(); roll back item 6 first (dc133fcfb20ccf9932efb49178136188 with the alarm, 2d59b4fad4cf3330c85e4b3e1646c485 without), then rerun part 2';
  end if;
  -- r3 (Codex r2 추가 3): 검사 전에 구독·원장 쓰기를 막는다. 진행 중이던 기기 동의(enable-timed)·발송 기록이 검사 뒤에
  -- 커밋되어 열과 함께 사라지지 않는다(share row exclusive: 읽기는 되고 쓰기는 이 트랜잭션이 끝날 때까지 기다린다).
  lock table flowme_private.tu_push_v1 in share row exclusive mode;
  if has_03 then lock table flowme_private.tu_alarm_log_v1 in share row exclusive mode; end if;
  for r in select * from (values
      ('flowme_private.tu_alarm_lunar_v1(integer,integer,integer,boolean)','34a561015dceb8bbd6ba551288f1d08a'),
      ('flowme_private.tu_alarm_month_day_v1(jsonb,date)','f3c633927d4c0db053dc88a168189396'),
      ('flowme_private.tu_alarm_day_check_v1(uuid,jsonb,date,boolean)','77095afb906675c4901f420fbaa54476'),
      ('flowme_private.tu_alarm_matches_v1(uuid,jsonb,date)','9b48e80aa0e5c982d2fd76d45d6f1813'),
      ('flowme_private.tu_alarm_rounds_v1(uuid,date,date)','dd42fc850d4ce1d20e708d4c0fc9857a'),
      ('flowme_private.tu_alarm_device_generation_v1()','6592a0ceda9a0d05d83352fa98cf764b'),
      ('flowme_private.tu_alarm_prefs_v1(jsonb)','5eaf4b7d41477645a60f1532be127d10'),
      ('flowme_private.tu_alarm_quiet_v1(time,boolean,time,time)','36a0f25f5a590d3687937ad47c754e24'),
      ('flowme_private.tu_alarm_folder_live_v1(uuid,text)','a9a151baf7ec68e115c72c71b6f1fcd3'),
      ('flowme_private.tu_alarm_parents_live_v1(uuid,text,text)','4207332636b0ed5441ea8a69b9fa4492'),
      ('flowme_private.tu_alarm_items_v1(uuid,date,date,time)','24743c50322ba5f6c998302c539f5803'),
      ('flowme_private.tu_alarm_summary_v1(uuid,date)','dd58e0e53aad55cfc37f7ebf010d3b0f'),
      ('flowme_private.tu_alarm_due_v1(text,timestamptz,uuid)','149d94c8755076c1230f1587c84518d2'),
      ('flowme_private.tu_alarm_device_v1(text,jsonb)','c9ca0aee352995c6f744760496fb6608'),
      ('public.flowme_tu_alarm_device_v1(text,jsonb)','d603ceb8e1169a3cafaa9fa601e92ea9'),
      ('flowme_private.tu_alarm_prune_v1()','da9c700e125409e116be36c31c51497b'),
      ('public.flowme_tu_alarm_prune_v1()','25e6bf7b6a41d9160a80b300d7dad53d'),
      ('flowme_private.tu_alarm_sweep_v1()','ce54598630576ad628b95c67f905ca90'),
      ('flowme_private.tu_alarm_tick_v1(text)','6fd0e36462760cf0af76adc5ce0376a7'),
      ('flowme_private.tu_alarm_take_v1(integer,uuid)','5d1195dc4d4ade783da1c81797b09e13'),
      ('flowme_private.tu_alarm_sending_v1(uuid)','76b6b684fd4bf4523edee8b8f206fef2'),
      ('flowme_private.tu_alarm_legacy_left_v1(date,integer)','0eebe6818e2c41ce2a6bd3bdbb4c733d'),
      ('public.flowme_tu_alarm_sending_v1(uuid)','3a7e4546545a2cb364e7b88f3d2ed434'),
      ('flowme_private.tu_alarm_prepare_v1(uuid)','ec4634054eb7343fe15a6a5e855dfa03'),
      ('flowme_private.tu_alarm_finish_v1(uuid,text)','7a6d7275f5e354fc0b3413fba97d41da'),
      ('flowme_private.tu_alarm_test_gone_v1(uuid,uuid,timestamptz)','7e345370b6c9a379936670b56df93ce2'),
      ('flowme_private.tu_alarm_enabled_v1()','1874b68a3a8c7f8603357694eb6cb89b'),
      ('flowme_private.tu_alarm_legacy_enqueue_v1(date)','4b11cff1b44ec58589a86c84fa874260'),
      ('public.flowme_tu_alarm_legacy_enqueue_v1(date)','a28b2042a754caa435fa6c7b9d0d1d35'),
      ('public.flowme_tu_alarm_take_v1(integer,uuid)','3cc2331efc35c45682efae8dde803555'),
      ('public.flowme_tu_alarm_prepare_v1(uuid)','6ec827bbbe2bb69175317911c82e37dd'),
      ('public.flowme_tu_alarm_finish_v1(uuid,text)','f9011533af9ca5037ff4fe72161a6e5d'),
      ('public.flowme_tu_alarm_test_gone_v1(uuid,uuid,timestamptz)','0270f29f3fec99feef05781e24a3569a'),
      ('public.flowme_tu_alarm_enabled_v1()','db755fddaf4f54ac638c76e1ed89505a'),
      ('flowme_private.tu_alarm_switch_v1(boolean)','63284efdff4cd4a0071a37c72da688f3')
  ) x(sig,digest) loop
    if to_regprocedure(r.sig) is not null then
      select md5(replace(prosrc,chr(13),'')) into actual from pg_proc where oid=to_regprocedure(r.sig);
      if actual is distinct from r.digest then raise exception 'HOLD: function drift %',r.sig; end if;
    end if;
  end loop;
  -- 03이 강화한 두 함수(남는다)는 03이 있으면 강화본이다. 없으면 11/23 원본이거나, 2부를 이미 마친 뒤의 다시 실행이면 강화본이다.
  -- r4 원칙 9 (Codex r3 추가 3·5): IF 조건 안의 CASE … THEN은 PL/pgSQL이 IF의 THEN으로 읽어 이 블록 전체가 파싱되지 않았다.
  -- 지문을 먼저 변수에 읽고 CASE 없이 비교한다.
  push_now := array[(select md5(replace(prosrc,chr(13),'')) from pg_proc where oid=to_regprocedure('flowme_private.tu_push_remove_v1(text)')),
                    (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid=to_regprocedure('flowme_private.tu_push_drop_v1(jsonb)'))];
  if push_now is distinct from array['473a36186cac836ba5666cec281963f4','af4a41bc6e443a95826654fc58f57997']
     and (has_03 or push_now is distinct from array['5c92570363aab83ca44268d54c51b2ae','df9593b673c7d569e1ef97b720e8218e']) then
    raise exception 'HOLD: push function drift';
  end if;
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

-- 계정 삭제 검사에서 원장 항목만 뺀다. item 6이 있으면 위 첫 검사가 이미 멈췄다. 기준(2d59b4fa…)이면 할 일이 없다.
do $restore_erase_guard$
declare
  f oid := 'flowme_private.tu_account_clear_v1()'::regprocedure;
  def text; current_hash text; old_end text := '''tu_record_notes_v1'',''tu_time_blocks_v1''';
  new_end text := old_end||',''tu_alarm_log_v1''';
begin
  select md5(replace(prosrc,chr(13),'')),pg_get_functiondef(f) into strict current_hash,def from pg_proc where oid=f;
  if current_hash='2d59b4fad4cf3330c85e4b3e1646c485' then return; end if;
  if current_hash<>'dc133fcfb20ccf9932efb49178136188'
     or (length(def)-length(replace(def,new_end,'')))/length(new_end)<>2 then raise exception 'HOLD: account guard drift'; end if;
  execute replace(def,new_end,old_end);
  if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid=f) is distinct from '2d59b4fad4cf3330c85e4b3e1646c485' then
    raise exception 'HOLD: account guard after rollback';
  end if;
end
$restore_erase_guard$;

-- 공개 진입부터 의존 순서로 철거한다. CASCADE를 사용하지 않아 새 의존자가 있으면 이 트랜잭션이 중단된다.
drop function if exists public.flowme_tu_alarm_device_v1(text,jsonb), public.flowme_tu_alarm_take_v1(integer,uuid),
  public.flowme_tu_alarm_legacy_enqueue_v1(date), public.flowme_tu_alarm_sending_v1(uuid),
  public.flowme_tu_alarm_prepare_v1(uuid), public.flowme_tu_alarm_finish_v1(uuid,text),
  public.flowme_tu_alarm_test_gone_v1(uuid,uuid,timestamptz), public.flowme_tu_alarm_enabled_v1(), public.flowme_tu_alarm_prune_v1();
drop function if exists flowme_private.tu_alarm_switch_v1(boolean), flowme_private.tu_alarm_tick_v1(text);
drop function if exists flowme_private.tu_alarm_prepare_v1(uuid), flowme_private.tu_alarm_take_v1(integer,uuid),
  flowme_private.tu_alarm_legacy_enqueue_v1(date), flowme_private.tu_alarm_legacy_left_v1(date,integer),
  flowme_private.tu_alarm_sending_v1(uuid), flowme_private.tu_alarm_sweep_v1(),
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
-- 남기는 것: 02의 쓰기 함수, 01의 matches·day_check·month_day·lunar와 두 색인, 강화한 11/23 두 함수.
-- 저장한 할 일·계정 설정·구독 행·회차 ext·진행 기록은 지우지 않는다. 구버전은 알림 확장 키를 무시한다.
notify pgrst,'reload schema';
commit;
-- 2부 성공 후 00을 다시 읽어 확인한다. r4 원칙 9: 남긴 것(02 디스패처 6904f43b…, 강화한 push 두 함수, 01의 판정 함수 넷과
-- 두 색인)은 00이 PASS_REINSTALL로 보고하고, 그 밖의 알림 객체가 하나라도 남으면 new_alarm_objects가 HOLD다.
-- 다시 설치는 00 → 01(남긴 것을 지문으로 받고 그 자리에 다시 만든다) → 02(이미 적용, 그대로 끝) → 03(강화본을 받는다) → 80.
