-- FlowMe 시각 알림 1단계 (N1 아침 시각 + N2 시작 전, 12/7 승인). 02: occ.put value.notify_off (이번 차례만 알리지 않기). 01 뒤.
-- 출처: Codex 설계 초안 sql-drafts/alarm-n1n2 (설계 codex-alarm-n1n2-design-20261207-0046). 적용·예약 전환은 운영자(총괄)가 한다.
-- 설계 초안. 운영 적용 전 00의 원본 지문을 확인하고 01의 회차 날짜 함수를 먼저 설치한다.
-- occ.put.value.notify_off: true는 이번 차례만 끈다. false와 null은 반복 설정을 다시 따른다.
-- 키를 생략한 구버전 요청은 기존 경로를 사용한다. DB에는 끈 경우만 ext.notify_off=true로 남긴다.
-- API의 계정 확인, 서명, epoch, 재시도 영수증, 권한, 회차 키(repeat_id, day)는 기존 코드를 사용한다.
-- 설치 대상은 비공개 TU 쓰기 함수 하나다.
-- r3 규칙 1 (Codex r2 P0-1·추가 1): 바꾸지 않은 칸의 작성 표시는 옮기지 않는다. 회차 시각도 제목·메모처럼 자기 표시를 두고,
-- 기록의 작성 기기·시각은 기록 칸이 바뀔 때만 옮긴다(앱 stage3-decision.ts와 같은 규칙). 이 쓰기 함수는 되돌리지 않는다:
-- 배포된 앱이 보낼 수 있는 모양을 계속 받고, 위 두 수정도 남긴다(90 참고).
-- r4 원칙 1 (총괄 안 B, Codex r3 P0-1·추가 1·새 위험 1): 작성자는 이 함수가 남긴 표시(v:2)에서만 믿는다. 표시가 없거나 v:2가
-- 아닌 칸은 '모름'으로 보고 작성자와 상관없이 버전만 본다. 표시가 없는 칸은 회차의 기준점(pin)을 쓴다. 기록 칸도 v:2 기록
-- 표시가 없으면 버전만 본다. 계정 설정(settings.set)도 키마다 같은 표시('~키', '~pin')를 settings 안에 둔다.

begin;

do $alarm_wire$
declare
  dispatcher regprocedure := pg_catalog.to_regprocedure('flowme_private.tu_dispatch_stage3(jsonb,jsonb)');
  matcher regprocedure := pg_catalog.to_regprocedure('flowme_private.tu_alarm_matches_v1(uuid,jsonb,date)');
  base_md5 constant text := '25dd38209b311797ba0020bc5760665c';
  next_md5 constant text := '6904f43bf34e4d7805321f6cddec379c';
  begin_mark constant text := E'/* FLOWME-ALARM-02-BEGIN */\n';
  end_mark constant text := E'/* FLOWME-ALARM-02-END */\n';
  original_body text;
  next_body text;
  original_ddl text;
  current_hash text;
  anchor_pos integer;
  piece record;
begin
  if dispatcher is null or matcher is null or not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = matcher and p.prorettype = 'boolean'::regtype
  ) then
    raise exception '02 requires the existing TU dispatcher and the 01 recurrence matcher';
  end if;

  select pg_catalog.replace(p.prosrc, E'\r', ''),
         pg_catalog.replace(pg_catalog.pg_get_functiondef(p.oid), E'\r', '')
    into strict original_body, original_ddl
    from pg_catalog.pg_proc p where p.oid = dispatcher and not p.prosecdef;
  if pg_catalog.has_function_privilege('anon', dispatcher, 'EXECUTE')
     or pg_catalog.has_function_privilege('authenticated', dispatcher, 'EXECUTE')
     or pg_catalog.has_function_privilege('service_role', dispatcher, 'EXECUTE') then
    raise exception '02 expected the private TU dispatcher with its existing restricted grants';
  end if;
  current_hash := pg_catalog.md5(original_body);
  if current_hash = next_md5 then return; end if;
  if current_hash <> base_md5 then
    raise exception '02 dispatcher base differs. Expected %, found %', base_md5, current_hash;
  end if;

  next_body := original_body;
  -- 기존 본문에서 아래 여섯 위치에만 코드를 더한다. 표식 사이의 줄을 제거하면 원문 지문이 복구된다.
  for piece in
    select * from (values
      ($anchor$  entries jsonb:='[]';$anchor$,
       $add$  alarm_has boolean := false;
  alarm_only boolean := false;
  alarm_muted boolean;
  time_patch jsonb;
$add$),
      ($anchor$        fresh:=old||jsonb_build_object('settings',saved);$anchor$,
       $add$        -- r4 원칙 1 (Codex r3 새 위험 1): 바꾸는 키마다 자기 표시('~키', 없으면 '~pin')로 판정한다. 하나라도 낡았으면
        -- 명령 전체를 두고(kept-other) 아무 키도 쓰지 않는다. 앱 stage3-decision.ts settings.set과 같다.
        if jsonb_typeof(saved#>'{~pin,s}') is distinct from 'number' then
          saved := saved || jsonb_build_object('~pin', jsonb_build_object('s', coalesce(old->'seq', '0'::jsonb)));
        end if;
        for field in
          select 'displayName' where patch ? 'displayName' and (old#>'{settings,displayName}') is distinct from (patch->'displayName')
          union all
          select 'notifications.' || property_name.name
            from jsonb_object_keys(coalesce(patch->'notifications', '{}'::jsonb)) as property_name(name)
            where (old#>array['settings','notifications',property_name.name]) is distinct from (patch#>array['notifications',property_name.name])
        loop
          prior_mark := case when jsonb_typeof(saved#>array['~' || field, 's']) = 'number' then saved->('~' || field) else saved->'~pin' end;
          if (prior_mark->>'s')::numeric > (op->>'base')::numeric
             and (prior_mark->'v' is distinct from '2'::jsonb or prior_mark->'d' is distinct from to_jsonb(device)) then
            return '{"result":"kept-other"}'::jsonb;
          end if;
          saved := jsonb_set(saved, array['~' || field], jsonb_build_object('s', mark->'s', 'd', device, 'v', 2), true);
        end loop;
$add$),
      ($anchor$        if (old is null or old->>'deleted_at' is not null) and flowme_private.tu_matches_stage3(template,target) is not true$anchor$,
       $add$        alarm_has := patch ? 'notify_off';
        if alarm_has then
          if jsonb_typeof(patch->'notify_off') not in ('boolean','null') then
            raise exception using errcode='TU001',message='shape';
          end if;
          if template is null or template->>'deleted_at' is not null then
            raise exception using errcode='TU001',message='missing';
          end if;
          if (old is null or old->>'deleted_at' is not null)
             and flowme_private.tu_alarm_matches_v1(actor,template,target) is not true then
            raise exception using errcode='TU001',message='date';
          end if;
          alarm_muted := patch->'notify_off' = 'true'::jsonb;
          patch := patch - 'notify_off';
          alarm_only := patch = '{}'::jsonb and not (op ? 'add');
          if alarm_only then
            if old->>'deleted_at' is null and old->>'status' in ('done','skipped','detached') then
              return '{"result":"kept-other"}'::jsonb;
            end if;
            -- 같은 값이거나 가상 회차가 이미 반복 설정을 따르면 행을 만들지 않는다.
            if alarm_muted = coalesce(old->>'deleted_at' is null and old#>'{ext,notify_off}' = 'true'::jsonb, false) then
              return '{"result":"noop"}'::jsonb;
            end if;
          end if;
        else
$add$),
      ($anchor$        if not flowme_private.tu_keys_internal_v1(patch,'{}',array['status','percent','memo','time','title_snapshot'$anchor$,
       $add$        end if;
$add$),
      ($anchor$        foreach text_field in array array['title_snapshot','memo'] loop$anchor$,
       $add$        -- r3 규칙 1 (Codex r2 추가 1): 회차 시각과 이번만 끄기도 제목·메모처럼 자기 표시를 쓰고, 값이 바뀔 때만 표시를 옮긴다.
        -- r4 원칙 1 (총괄 안 B): 작성자는 이 함수가 남긴 표시(v:2)에서만 믿는다. 그 밖의 표시(02 이전 행, 위에서 행의 seq·기기로
        -- 만든 표시)는 '모름'이라 누가 썼든 버전만 본다. 표시가 없는 칸은 회차의 기준점(pin: 이 함수가 처음 쓸 때의 seq, 새
        -- 회차는 0)을 쓴다. 앱 stage3-decision.ts staleMark와 같다. 아래 기존 반복문은 같은 칸을 다시 보지만 이미 이 기기
        -- 표시라 통과하고, 그 반복문이 v 없이 다시 쓴 표시는 textMarks를 저장하기 전에 v:2로 되살린다.
        if old is not null and old->>'deleted_at' is null and jsonb_typeof(old#>'{ext,textMarks}') is distinct from 'object' then
          text_marks := '{}'::jsonb;
        end if;
        if jsonb_typeof(text_marks#>'{pin,s}') is distinct from 'number' then
          text_marks := text_marks || jsonb_build_object('pin', jsonb_build_object('s',
            case when old is not null and old->>'deleted_at' is null then old->'seq' else '0'::jsonb end));
        end if;
        if patch ? 'time' then incoming_fields := incoming_fields + 1; end if;
        if alarm_has then incoming_fields := incoming_fields + 1; end if;
        foreach text_field in array array['notify_off','title_snapshot','memo','time','own_values'] loop
          if (case text_field
                when 'notify_off' then alarm_has and alarm_muted is distinct from coalesce(fresh#>'{ext,notify_off}' = 'true'::jsonb, false)
                when 'time' then patch ? 'time' and (fresh->>'time')::time is distinct from (patch->>'time')::time
                when 'own_values' then patch ? 'own_values' and coalesce(fresh#>'{ext,own_values}', '{}'::jsonb)
                  is distinct from coalesce(nullif(patch->'own_values', 'null'::jsonb), '{}'::jsonb)
                else patch ? text_field and fresh->text_field is distinct from patch->text_field end) then
            prior_mark := case when jsonb_typeof(text_marks#>array[text_field, 's']) = 'number' then text_marks->text_field else text_marks->'pin' end;
            if (prior_mark->>'s')::numeric > (op->>'base')::numeric
               and (prior_mark->'v' is distinct from '2'::jsonb or prior_mark->'d' is distinct from to_jsonb(device)) then
              raise exception using errcode='TU001',message='exists';
            end if;
            text_marks := jsonb_set(text_marks, array[text_field], jsonb_build_object('s', mark->'s', 'd', device, 'v', 2), true);
          end if;
        end loop;
        if alarm_has and alarm_muted is distinct from coalesce(fresh#>'{ext,notify_off}' = 'true'::jsonb, false) then
          if alarm_muted then
            fresh := jsonb_set(fresh,'{ext,notify_off}','true'::jsonb);
          else
            fresh := fresh #- '{ext,notify_off}';
          end if;
        end if;
$add$),
      ($anchor$        -- 20261124140000 (Neon review of 17819716): the round's version (after an undo, the one it put back) against base;$anchor$,
       $add$        -- r3 규칙 1: 시각은 기록 칸이 아니다. 아래 기록 낡음 검사는 시각을 글자 칸처럼 보고(stage3-decision.ts와 같다) 끝나면 되돌린다.
        time_patch := patch->'time';
        patch := patch - 'time';
        -- r4 원칙 1 (Codex r3 P0-1): v:2 기록 표시가 없는 회차는 기록의 작성 기기·시각을 믿지 않는다(예전 메모 쓰기가 옮겼을 수
        -- 있다). 기록 버전이 기준보다 새로우면 누가 썼든 아래 기존 규칙과 같은 결과를 낸다(앱 recordStale).
        if old is not null and old->>'deleted_at' is null and not (patch ? 'item')
           and (jsonb_typeof(text_marks#>'{record,s}') is distinct from 'number' or text_marks#>'{record,v}' is distinct from '2'::jsonb)
           and coalesce((old#>>'{ext,recVer}')::bigint, case when (old#>>'{ext,version,row}')::bigint = (old->>'seq')::bigint
             then (old#>>'{ext,version,s}')::bigint else (old->>'seq')::bigint end) > (op->>'base')::bigint then
          if op ? 'add' then patch := patch - array['status','percent','done_on','done_kind'];
          elsif incoming_fields = 0 then return '{"result":"kept-other"}'::jsonb;
          elsif exists(select 1 from jsonb_object_keys(patch) as property_name(name)
            where property_name.name not in ('memo','title_snapshot','own_values')) then raise exception using errcode='TU001',message='exists';
          end if;
        end if;
$add$),
      ($anchor$        fresh:=fresh||jsonb_build_object('ext',coalesce(fresh->'ext','{}'::jsonb)||jsonb_build_object('textMarks',text_marks));$anchor$,
       $add$        if time_patch is not null then patch := patch || jsonb_build_object('time', time_patch); end if;
        -- r4 원칙 1: 이번 쓰기가 남긴 표시(s가 이번 seq, d가 이 기기)는 모두 이 함수의 표시(v:2)다.
        select coalesce(jsonb_object_agg(e.key, case when e.value->'s' = mark->'s' and e.value->'d' = to_jsonb(device)
            then e.value || '{"v":2}'::jsonb else e.value end), '{}'::jsonb)
          into text_marks from jsonb_each(text_marks) as e;
$add$),
      ($anchor$        -- 20261124140000: an add lands on what the occurrence holds now;$anchor$,
       $add$        -- 알림만 바꿨을 때에는 기존 시각, 진행률, 완료 상태, 분리한 할 일을 다시 쓰지 않는다.
        if not alarm_only then
$add$),
      ($anchor$    end case;
    if fresh ? 'groups' then$anchor$,
       $add$        end if;
        -- r3 규칙 1 (Codex r2 P0-1): 기록의 작성 기기·시각(device_id, at_ms)은 recVer와 함께, 기록 칸이 바뀔 때만 옮긴다
        -- (tu_occ_record_version_v1과 같은 칸, stage3-decision.ts occurrenceRecordChanged). 메모·시각·음소거만 바꾼 쓰기는
        -- 기존 회차의 기록 표시를 그대로 두어, 그 뒤에 도착한 오래된 진행값이 더 새로운 값을 덮지 못한다. 기록이 없는 새
        -- 회차의 기록 시각은 0이다.
        -- r4 원칙 1: 기록 칸을 바꾼 쓰기와 새 회차에는 v:2 기록 표시를 남긴다. 그 뒤로는 기록의 작성 기기·시각을 믿는다.
        if old is not null and old->>'deleted_at' is null then
          if (fresh->>'status', (fresh->>'percent')::numeric, (fresh->>'done_on')::date, fresh->>'done_kind',
              (fresh->>'amount')::numeric, (fresh->>'started_at')::timestamptz, coalesce(fresh->'done_item_ids','[]'::jsonb))
             is not distinct from (old->>'status', (old->>'percent')::numeric, (old->>'done_on')::date, old->>'done_kind',
              (old->>'amount')::numeric, (old->>'started_at')::timestamptz, coalesce(old->'done_item_ids','[]'::jsonb)) then
            fresh := fresh || jsonb_build_object('at_ms', old->'at_ms', 'device_id', old->'device_id');
          else
            fresh := jsonb_set(fresh, '{ext,textMarks,record}', jsonb_build_object('s', mark->'s', 'd', device, 'v', 2), true);
          end if;
        else
          fresh := jsonb_set(fresh, '{ext,textMarks,record}', jsonb_build_object('s', mark->'s', 'd', device, 'v', 2), true);
          if coalesce(fresh->>'status','open') = 'open' and coalesce((fresh->>'percent')::numeric,0) = 0
              and fresh->>'amount' is null and fresh->>'started_at' is null and fresh->>'done_kind' is null
              and fresh->>'done_on' is null and jsonb_array_length(coalesce(fresh->'done_item_ids','[]'::jsonb)) = 0 then
            fresh := fresh || '{"at_ms":0}'::jsonb;
          end if;
        end if;
$add$)
    ) as changes(anchor, addition)
  loop
    anchor_pos := pg_catalog.strpos(next_body, piece.anchor);
    if anchor_pos = 0 or pg_catalog.strpos(pg_catalog.substr(next_body, anchor_pos + 1), piece.anchor) > 0 then
      raise exception '02 dispatcher anchor is missing or repeated: %', piece.anchor;
    end if;
    next_body := pg_catalog.replace(next_body, piece.anchor, begin_mark || piece.addition || end_mark || piece.anchor);
  end loop;
  if pg_catalog.md5(next_body) <> next_md5 then
    raise exception '02 dispatcher target differs. Computed %', pg_catalog.md5(next_body);
  end if;

  -- 서버에 있는 함수 정의에서 본문만 바꾼다. OID, 소유자, 실행 권한, search_path를 보존한다.
  anchor_pos := pg_catalog.strpos(original_ddl, original_body);
  if anchor_pos = 0 or pg_catalog.strpos(pg_catalog.substr(original_ddl, anchor_pos + 1), original_body) > 0 then
    raise exception '02 could not uniquely locate the dispatcher body in its current DDL';
  end if;
  execute pg_catalog.replace(original_ddl, original_body, next_body);
  select pg_catalog.md5(pg_catalog.replace(p.prosrc, E'\r', '')) into strict current_hash
    from pg_catalog.pg_proc p where p.oid = dispatcher and not p.prosecdef;
  if current_hash <> next_md5 then raise exception '02 dispatcher verification failed: %', current_hash; end if;
end;
$alarm_wire$;

commit;
