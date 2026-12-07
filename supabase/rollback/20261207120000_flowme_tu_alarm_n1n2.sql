-- FlowMe 시각 알림 1단계 (N1 아침 시각 + N2 시작 전, 12/7 승인). 되돌리기: 1부 운영 복귀(데이터 보존), 2부 선택적 철거.
-- 출처: Codex 설계 초안 sql-drafts/alarm-n1n2 (설계 codex-alarm-n1n2-design-20261207-0046). 적용·예약 전환은 운영자(총괄)가 한다.
-- 설계 초안. DB 실행 NOT_RUN. 1부는 서비스 복귀, 2부는 승인된 물리 철거다.
-- r3 규칙 2 (Codex r2 P1-4): 되돌리기는 "한동안 기다리기"에 기대지 않는다. 02(쓰기 함수)는 철거하지 않고 남긴다.
-- 02가 쓰는 01의 판정 함수(matches·day_check·month_day·lunar)와 두 색인도 남긴다. 2부는 03 전체와 01의 tu_alarm_rounds_v1만 지운다.
-- r3 규칙 6: 03이 강화한 11/23 tu_push_remove_v1·tu_push_drop_v1은 되돌리지 않는다(03의 열을 쓰지 않는다).
-- r5 원칙 1 (Codex r4 P0-1, P1-13): 보내는 길은 하나다. 1부(스위치 OFF)는 tick을 지우고 아무것도 보내지 않는다(아침 요약도
-- 멈춘다). 11/23 아침 cron은 03이 지웠고 이 파일은 다시 만들지 않는다. Edge도 11/23 판으로 되돌리지 않는다(새 Edge는 03이
-- 없으면 503 not-installed로 아무것도 보내지 않는다).
-- r5 원칙 6: v1 앱은 회차 알림 끄기(notify_off)를 만들지 않는다. 그래서 앱을 되돌릴 때 기다릴 회차 알림 명령이 없다.
-- 다시 설치는 아래 2부 끝의 순서를 따른다(r4 원칙 9).
-- r6 (Codex r5 10, 11): 1부는 어느 배포 단계에서 실행해도 같은 결과를 낸다 — 알림 작업 0개, 아무것도 보내지 않음.
-- 03 전이나 03이 실패한 뒤(스위치 함수 없음)에는 남아 있는 11/23 아침 cron을 같은 확인(주기·명령 지문·DB·작업자) 뒤 지운다.
-- 그 작업이 원본과 다르면 아무것도 바꾸지 않고 HOLD로 멈춘다. 스위치가 있으면 switch(false)가 tick을 지우고 발송 기록을 모두
-- 지운다(꺼진 동안 30일을 넘는 기록이 남지 않는다). 끝에 PASS_OFF_NOTHING_SENT 한 줄이 나와야 성공이다.
-- r6 확인 (Codex r5 11): 실행자에게 cron.job이 전부 보이지 않으면(행 보안으로 다른 소유자의 작업이 숨겨짐) '없음'으로 보지
-- 않고 아무것도 바꾸기 전에 HOLD로 멈춘다. 00·80의 catalog_visibility와 같은 검사다.
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $stop$
declare m text; job cron.job%rowtype; had_03 boolean := to_regprocedure('flowme_private.tu_alarm_switch_v1(boolean)') is not null;
begin
  if row_security_active('cron.job'::regclass) then
    raise exception 'HOLD: cron.job is not fully visible to this role (row security); nothing was turned off';
  end if;
  select * into job from cron.job where jobname='flowme-morning-push';
  if found then
    if job.schedule<>'0 23 * * *' or md5(replace(job.command,chr(13),''))<>'1f43cd1459ef24d0cb5765a04ebd6ecc'
       or job.database<>current_database() or job.username<>current_user then
      raise exception 'HOLD: 11/23 morning job differs; nothing was turned off';
    end if;
    perform cron.unschedule(job.jobid);
  end if;
  if had_03 then
    select md5(replace(prosrc,chr(13),'')) into m from pg_proc where oid=to_regprocedure('flowme_private.tu_alarm_switch_v1(boolean)');
    if m is distinct from '388dc572c107eb26c582f77ae984cae1' then raise exception 'HOLD: switch drift'; end if;
    perform flowme_private.tu_alarm_switch_v1(false);
  end if;
  if exists(select from cron.job where jobname in ('flowme-alarm-tick','flowme-morning-push')) then
    raise exception 'HOLD: an alarm job is still scheduled';
  end if;
  raise notice 'PASS_OFF_NOTHING_SENT: no alarm job is scheduled (03 %)', case when had_03 then 'applied: switch off, delivery log cleared' else 'not applied: 11/23 morning job removed if it was there' end;
end
$stop$;
commit;
-- r5 원칙 1: 여기까지면 tick이 없어지고 아무것도 보내지 않는다(아침 요약 포함). 11/23 cron을 다시 켜지 않는다.
-- 이미 푸시 서비스에 넘어간 요청은 취소할 수 없다. 80의 PASS_OFF_NOTHING_SENT로 대조(03 전이면 80 대신 위 알림 한 줄).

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
      ('flowme_private.tu_alarm_due_v1(text,timestamptz,uuid)','7935d08f4d3419d5c4a06cf4b7028778'),
      ('flowme_private.tu_alarm_device_v1(text,jsonb)','be87f8b702e48cad726c8f8e3e7f6517'),
      ('public.flowme_tu_alarm_device_v1(text,jsonb)','d603ceb8e1169a3cafaa9fa601e92ea9'),
      ('flowme_private.tu_alarm_prune_v1()','da9c700e125409e116be36c31c51497b'),
      ('flowme_private.tu_alarm_sweep_v1()','ce54598630576ad628b95c67f905ca90'),
      ('public.flowme_tu_alarm_prune_v1()','25e6bf7b6a41d9160a80b300d7dad53d'),
      ('flowme_private.tu_alarm_tick_v1()','817dba266652f3715b8fcc7951090d17'),
      ('flowme_private.tu_alarm_take_v1(integer,uuid)','ea1532710d74b12961d91774c6f7b50f'),
      ('flowme_private.tu_alarm_ready_v1(flowme_private.tu_alarm_log_v1,timestamptz)','cd63551e8948b823f8bca64b9187d330'),
      ('flowme_private.tu_alarm_prepare_v1(uuid)','30621887c40eb854f5da26e72d99e823'),
      ('flowme_private.tu_alarm_sending_v1(uuid)','8e27bd7ed91b96584490b42673d749f8'),
      ('flowme_private.tu_alarm_finish_v1(uuid,text)','ac629b5f3eb6487f223854e92166ccf4'),
      ('flowme_private.tu_alarm_test_gone_v1(uuid,uuid,timestamptz)','7e345370b6c9a379936670b56df93ce2'),
      ('flowme_private.tu_alarm_enabled_v1()','1874b68a3a8c7f8603357694eb6cb89b'),
      ('public.flowme_tu_alarm_sending_v1(uuid)','3a7e4546545a2cb364e7b88f3d2ed434'),
      ('public.flowme_tu_alarm_take_v1(integer,uuid)','3cc2331efc35c45682efae8dde803555'),
      ('public.flowme_tu_alarm_prepare_v1(uuid)','6ec827bbbe2bb69175317911c82e37dd'),
      ('public.flowme_tu_alarm_finish_v1(uuid,text)','f9011533af9ca5037ff4fe72161a6e5d'),
      ('public.flowme_tu_alarm_test_gone_v1(uuid,uuid,timestamptz)','0270f29f3fec99feef05781e24a3569a'),
      ('public.flowme_tu_alarm_enabled_v1()','db755fddaf4f54ac638c76e1ed89505a'),
      ('flowme_private.tu_alarm_switch_v1(boolean)','388dc572c107eb26c582f77ae984cae1')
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
    -- r5 원칙 1: 1부를 마치면 알림 작업이 하나도 없다(tick도, 11/23 cron도).
    if not found or exists(select from cron.job where jobname in ('flowme-alarm-tick','flowme-morning-push')) then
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
  public.flowme_tu_alarm_sending_v1(uuid),
  public.flowme_tu_alarm_prepare_v1(uuid), public.flowme_tu_alarm_finish_v1(uuid,text),
  public.flowme_tu_alarm_test_gone_v1(uuid,uuid,timestamptz), public.flowme_tu_alarm_enabled_v1(), public.flowme_tu_alarm_prune_v1();
drop function if exists flowme_private.tu_alarm_switch_v1(boolean), flowme_private.tu_alarm_tick_v1();
drop function if exists flowme_private.tu_alarm_prepare_v1(uuid), flowme_private.tu_alarm_take_v1(integer,uuid),
  flowme_private.tu_alarm_sending_v1(uuid), flowme_private.tu_alarm_sweep_v1(),
  flowme_private.tu_alarm_finish_v1(uuid,text), flowme_private.tu_alarm_test_gone_v1(uuid,uuid,timestamptz),
  flowme_private.tu_alarm_device_v1(text,jsonb), flowme_private.tu_alarm_enabled_v1(), flowme_private.tu_alarm_prune_v1();
-- r5: prepare·sending이 쓰는 확인 함수. 원장 테이블의 행 형식을 인자로 받으므로 테이블보다 먼저 지운다.
drop function if exists flowme_private.tu_alarm_ready_v1(flowme_private.tu_alarm_log_v1,timestamptz);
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
-- 다시 설치는 최초 설치와 같은 순서다(r6, Codex r5 12): 00 → 01(남긴 것을 지문으로 받고 그 자리에 다시 만든다) → 02(이미 적용,
-- 그대로 끝) → 03(강화본을 받는다) → 새 Edge → 80(PASS_OFF_NOTHING_SENT여야 다음으로) → KST 00:00~05:50에 switch(true)
-- → 80(PASS_ON_ONE_TICK). 80이 HOLD면 켜지 않는다. 2부가 기기별 시각 알림 동의 열을 지웠으므로 다시 만든 열은 모두 false다:
-- 시작 전 알림을 받을 기기마다 사용자가 알림 설정에서 '이 기기에서 받기'를 다시 눌러야 한다(아침 요약은 동의 없이 받는다).
