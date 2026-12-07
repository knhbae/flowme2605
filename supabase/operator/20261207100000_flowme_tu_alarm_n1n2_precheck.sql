-- FlowMe 시각 알림 1단계 (N1 아침 시각 + N2 시작 전, 12/7 승인). 읽기 전용 precheck (01 적용 전).
-- 출처: Codex 설계 초안 sql-drafts/alarm-n1n2 (설계 codex-alarm-n1n2-design-20261207-0046). 적용·예약 전환은 운영자(총괄)가 한다.
-- 운영자가 01 적용 전에 확인하는 읽기 전용 초안. 후보 9a01896c의 마이그레이션이 기준이다.
-- 각 결과의 HOLD, 접근 오류 또는 누락은 진행 보류다. 마지막 ROLLBACK까지 한 세션에서 실행한다.
-- 상태, 스키마 이름, 건수만 출력한다. 할 일, 구독, Vault 값, 예약 명령 본문, HTTP 응답은 조회 결과에 포함하지 않는다.
BEGIN READ ONLY;
SET TRANSACTION ISOLATION LEVEL REPEATABLE READ;
SET LOCAL search_path = pg_catalog;

WITH expected(name) AS (VALUES ('anon'),('authenticated'),('service_role'))
SELECT 'role' AS check_kind, name, CASE WHEN to_regrole(name) IS NOT NULL THEN 'PASS' ELSE 'HOLD' END AS status
FROM expected ORDER BY name;

WITH expected(name) AS (VALUES ('pg_cron'),('pg_net'),('supabase_vault'))
SELECT 'extension' AS check_kind, e.name, x.extversion,
       CASE WHEN x.oid IS NOT NULL THEN 'PASS' ELSE 'HOLD' END AS status
FROM expected e LEFT JOIN pg_extension x ON x.extname = e.name ORDER BY e.name;

-- 애플리케이션 역할이 private 이름을 해석할 수 있어야 invoker 래퍼가 동작한다.
WITH expected(name) AS (VALUES ('authenticated'),('service_role'))
SELECT 'schema_usage' AS check_kind, e.name,
       CASE WHEN has_schema_privilege(to_regrole(e.name), to_regnamespace('flowme_private'), 'USAGE')
            THEN 'PASS' ELSE 'HOLD' END AS status
FROM expected e ORDER BY e.name;

WITH expected(tab, names, types) AS (VALUES
  ('tu_accounts_v1', ARRAY['owner_id','state','settings'], ARRAY['uuid','text','jsonb']),
  ('tu_tasks_v1', ARRAY['owner_id','id','parent_id','folder_id','title','status','do_unit','do_date','do_time','due_date','notify_off','own_values','ext','deleted_at','repeat_from','sort_key'],
    ARRAY['uuid','text','text','text','text','text','text','date','time','date','boolean','jsonb','jsonb','timestamptz','jsonb','text']),
  ('tu_folders_v1', ARRAY['owner_id','id','ext','deleted_at'], ARRAY['uuid','text','jsonb','timestamptz']),
  ('tu_flow_imports_v1', ARRAY['owner_id','folder_id','flow_ref','paused_at'], ARRAY['uuid','text','jsonb','timestamptz']),
  ('tu_repeats_v1', ARRAY['owner_id','id','folder_id','title','time','rule','start_date','ends','stopped_on','notify_off','own_values','ext','deleted_at','seq','prev_repeat_id'],
    ARRAY['uuid','text','text','text','time','jsonb','date','jsonb','date','boolean','jsonb','jsonb','timestamptz','bigint','text']),
  ('tu_occurrences_v1', ARRAY['owner_id','repeat_id','day','status','time','title_snapshot','detached_task_id','ext','seq','deleted_at','updated_at','done_on'],
    ARRAY['uuid','text','date','text','time','text','text','jsonb','bigint','timestamptz','timestamptz','date']),
  ('tu_push_v1', ARRAY['owner_id','endpoint','p256dh','auth','morning','last_sent_on','created_at','updated_at'],
    ARRAY['uuid','text','text','text','boolean','date','timestamptz','timestamptz'])
), cols AS (
  SELECT e.tab, e.names[i] AS col, e.types[i] AS typ FROM expected e CROSS JOIN LATERAL generate_subscripts(e.names,1) s(i)
)
SELECT c.tab, c.col, c.typ AS expected_type,
       CASE WHEN a.atttypid = to_regtype(c.typ) THEN 'PASS' ELSE 'HOLD' END AS status
FROM cols c LEFT JOIN pg_attribute a ON a.attrelid = to_regclass('flowme_private.' || c.tab)
   AND a.attname = c.col AND a.attnum > 0 AND NOT a.attisdropped ORDER BY c.tab,c.col;

WITH names(tab) AS (VALUES ('tu_accounts_v1'),('tu_tasks_v1'),('tu_folders_v1'),('tu_flow_imports_v1'),('tu_repeats_v1'),('tu_occurrences_v1'),('tu_push_v1')),
roles AS (SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role'))
SELECT n.tab,
       CASE WHEN c.relkind = 'r' AND c.relrowsecurity AND c.relforcerowsecurity
            AND NOT EXISTS (SELECT 1 FROM roles r WHERE has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
               OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))
            THEN 'PASS' ELSE 'HOLD' END AS direct_access_and_rls
FROM names n LEFT JOIN pg_class c ON c.oid = to_regclass('flowme_private.' || n.tab) ORDER BY n.tab;

-- r3 (Codex r2 추가 5): 계정 삭제 검사는 기준(2d59b4fa…) 또는 item 6(20261207130000)만 적용된 본문(645453af…)을
-- 받는다. 03도 같은 두 값을 받는다(item 6 r2가 2d59b4fa→645453af, dc133fcf→cc4eb79b로 옮기고 정확히 되돌린다).
-- r3 (규칙 6): 03이 강화하는 11/23 tu_push_remove_v1·tu_push_drop_v1의 원본 지문.
-- r4 원칙 9 (Codex r3 새 위험 4): 90 2부 뒤 다시 설치할 때 남아 있는 지문(02를 적용한 디스패처, 03이 강화한 두 함수)은
-- PASS_REINSTALL이다. 01·02·03이 같은 지문을 받는다(02는 이미 적용이면 그대로 끝난다).
WITH pins(signature,expected,item6,kept) AS (VALUES
 ('flowme_private.tu_account_clear_v1()','2d59b4fad4cf3330c85e4b3e1646c485','645453af51ad52c144485fba3aa76e07',NULL),
 ('flowme_private.tu_dispatch_stage3(jsonb,jsonb)','25dd38209b311797ba0020bc5760665c',NULL,'6904f43bf34e4d7805321f6cddec379c'),
 ('flowme_private.tu_occ_record_version_v1()','c1f5aaa923bdcd8e57fb0a66174c08b2',NULL,NULL),
 ('flowme_private.tu_morning_rows_internal_v1(uuid,date)','48e3db00a94964f570523d5678f063cc',NULL,NULL),
 ('flowme_private.tu_push_remove_v1(text)','5c92570363aab83ca44268d54c51b2ae',NULL,'473a36186cac836ba5666cec281963f4'),
 ('flowme_private.tu_push_drop_v1(jsonb)','df9593b673c7d569e1ef97b720e8218e',NULL,'af4a41bc6e443a95826654fc58f57997')
)
SELECT s.signature, s.expected, md5(replace(p.prosrc,E'\r','')) AS actual_md5,
       CASE WHEN md5(replace(p.prosrc,E'\r','')) = s.expected THEN 'PASS'
            WHEN md5(replace(p.prosrc,E'\r','')) = s.item6 THEN 'PASS_ITEM6'
            WHEN md5(replace(p.prosrc,E'\r','')) = s.kept THEN 'PASS_REINSTALL' ELSE 'HOLD' END AS status
FROM pins s LEFT JOIN pg_proc p ON p.oid = to_regprocedure(s.signature) ORDER BY s.signature;
DO $item6_notice$
BEGIN
  IF (SELECT md5(replace(prosrc,E'\r','')) FROM pg_proc WHERE oid = to_regprocedure('flowme_private.tu_account_clear_v1()'))
     = '645453af51ad52c144485fba3aa76e07' THEN
    RAISE NOTICE 'PASS_ITEM6: item 6 (20261207130000, tu_anchor_series_v1) is already applied; 03 adds the alarm ledger after it (cc4eb79b…). To roll the alarm back later, roll item 6 back first.';
  END IF;
END
$item6_notice$;

WITH required(signature) AS (VALUES
  ('auth.uid()'),('flowme_private.live_session_v1()'),('flowme_private.tu_push_preview_internal_v1(uuid)'),
  ('net.http_post(text,jsonb,jsonb,jsonb,integer)'),('cron.schedule(text,text,text)'),('cron.unschedule(bigint)')
)
SELECT signature, CASE WHEN to_regprocedure(signature) IS NOT NULL THEN 'PASS' ELSE 'HOLD' END AS status
FROM required ORDER BY signature;

WITH private_only(signature) AS (VALUES ('flowme_private.tu_dispatch_stage3(jsonb,jsonb)'),
  ('flowme_private.tu_account_clear_v1()'),('flowme_private.tu_morning_rows_internal_v1(uuid,date)'),('flowme_private.tu_occ_record_version_v1()')),
  roles AS (SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role'))
SELECT x.signature,CASE WHEN p.oid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM roles r WHERE has_function_privilege(r.oid,p.oid,'EXECUTE'))
  AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
  THEN 'PASS' ELSE 'HOLD' END AS private_acl
FROM private_only x LEFT JOIN pg_proc p ON p.oid=to_regprocedure(x.signature) ORDER BY x.signature;

WITH required(suffix,auth_exec,service_exec) AS (VALUES
  ('push_set_v1(jsonb)',true,false),('push_remove_v1(text)',true,false),('push_state_v1(text)',true,false),
  ('push_test_v1(date)',true,false),('morning_claim_v1(date)',false,true),('push_drop_v1(jsonb)',false,true),('push_config_v1()',false,true)
), signatures AS (
  SELECT prefix || suffix AS signature, auth_exec, service_exec FROM required
  CROSS JOIN (VALUES ('public.flowme_tu_'),('flowme_private.tu_')) schema_name(prefix)
)
SELECT s.signature,
       CASE WHEN p.oid IS NOT NULL AND NOT has_function_privilege(to_regrole('anon'),p.oid,'EXECUTE')
            AND has_function_privilege(to_regrole('authenticated'),p.oid,'EXECUTE') = s.auth_exec
            AND has_function_privilege(to_regrole('service_role'),p.oid,'EXECUTE') = s.service_exec
            AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
                            WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
            THEN 'PASS' ELSE 'HOLD' END AS expected_execute
FROM signatures s LEFT JOIN pg_proc p ON p.oid=to_regprocedure(s.signature) ORDER BY s.signature;

-- 기존 구독의 endpoint PK, owner → 계정 CASCADE. 원문 endpoint도 데이터 행도 읽지 않는다.
WITH src AS (SELECT to_regclass('flowme_private.tu_push_v1') AS sub, to_regclass('flowme_private.tu_accounts_v1') AS acct),
cols AS (SELECT src.*, (SELECT a.attnum FROM pg_attribute a WHERE a.attrelid=src.sub AND a.attname='endpoint' AND NOT a.attisdropped) ep,
  (SELECT a.attnum FROM pg_attribute a WHERE a.attrelid=src.sub AND a.attname='owner_id' AND NOT a.attisdropped) sub_owner,
  (SELECT a.attnum FROM pg_attribute a WHERE a.attrelid=src.acct AND a.attname='owner_id' AND NOT a.attisdropped) acct_owner FROM src)
SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid=c.sub AND k.contype='p' AND k.conkey=ARRAY[c.ep] AND k.convalidated)
            AND EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid=c.sub AND k.confrelid=c.acct AND k.contype='f' AND k.confdeltype='c'
              AND k.conkey=ARRAY[c.sub_owner] AND k.confkey=ARRAY[c.acct_owner] AND k.convalidated)
            THEN 'PASS' ELSE 'HOLD' END AS base_subscription_keys FROM cols c;

-- 신규 객체가 일부라도 있으면 최초 적용 절차를 멈추고 80으로 상태를 확인한다. 이름이 같은 오버로드도 충돌로 본다.
-- r4 원칙 9: 90 2부가 남기는 01의 판정 함수 넷과 두 색인은 따로 본다. 정확히 그 지문으로 모두 있으면 PASS_REINSTALL,
-- 하나도 없으면 PASS(처음 설치), 일부만 있거나 지문이 다르면 HOLD.
-- r5 P2-18 (Codex r4): 남은 색인은 이름이 아니라 정의 전체(pg_get_indexdef: 테이블·열 순서·정렬·INCLUDE·WHERE)가 같아야 한다.
WITH kept(sig,digest) AS (VALUES
  ('flowme_private.tu_alarm_lunar_v1(integer,integer,integer,boolean)','34a561015dceb8bbd6ba551288f1d08a'),
  ('flowme_private.tu_alarm_month_day_v1(jsonb,date)','f3c633927d4c0db053dc88a168189396'),
  ('flowme_private.tu_alarm_day_check_v1(uuid,jsonb,date,boolean)','77095afb906675c4901f420fbaa54476'),
  ('flowme_private.tu_alarm_matches_v1(uuid,jsonb,date)','9b48e80aa0e5c982d2fd76d45d6f1813')),
kept_ix(name,def) AS (VALUES
  ('tu_alarm_occ_day_ix_v1','CREATE INDEX tu_alarm_occ_day_ix_v1 ON flowme_private.tu_occurrences_v1 USING btree (owner_id, day, repeat_id) WHERE (deleted_at IS NULL)'),
  ('tu_alarm_round_done_ix_v1','CREATE INDEX tu_alarm_round_done_ix_v1 ON flowme_private.tu_occurrences_v1 USING btree (owner_id, repeat_id, day DESC) INCLUDE (done_on) WHERE ((status = ''done''::text) AND (deleted_at IS NULL))')),
seen AS (SELECT count(p.oid) AS present, count(*) FILTER (WHERE md5(replace(p.prosrc,E'\r',''))=k.digest) AS same,
   (SELECT count(*) FROM kept_ix i WHERE to_regclass('flowme_private.'||i.name) IS NOT NULL) AS ix,
   (SELECT count(*) FROM kept_ix i JOIN pg_index x ON x.indexrelid=to_regclass('flowme_private.'||i.name)
     WHERE x.indisvalid AND x.indisready AND x.indislive AND pg_get_indexdef(x.indexrelid)=i.def) AS ix_same
  FROM kept k LEFT JOIN pg_proc p ON p.oid=to_regprocedure(k.sig))
SELECT 'kept_by_90_part2' AS check_kind, present+ix AS objects,
  CASE WHEN present=0 AND ix=0 THEN 'PASS' WHEN same=4 AND ix=2 AND ix_same=2 THEN 'PASS_REINSTALL' ELSE 'HOLD' END AS status FROM seen;

WITH reserved(schema_name,name_pattern) AS (VALUES ('flowme_private','^tu_alarm_'),('public','^flowme_tu_alarm_')),
kept(ns,name) AS (VALUES ('flowme_private','tu_alarm_lunar_v1'),('flowme_private','tu_alarm_month_day_v1'),
  ('flowme_private','tu_alarm_day_check_v1'),('flowme_private','tu_alarm_matches_v1'),
  ('flowme_private','tu_alarm_occ_day_ix_v1'),('flowme_private','tu_alarm_round_done_ix_v1')),
collisions AS (
  SELECT n.nspname AS ns,p.proname::text AS name FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   JOIN reserved r ON n.nspname=r.schema_name AND p.proname::text ~ r.name_pattern
   WHERE NOT EXISTS (SELECT 1 FROM kept k WHERE k.ns=n.nspname AND k.name=p.proname::text
     AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace=p.pronamespace AND q.proname=p.proname)=1)
  UNION ALL SELECT n.nspname,c.relname::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   JOIN reserved r ON n.nspname=r.schema_name AND c.relname::text ~ r.name_pattern
   WHERE NOT EXISTS (SELECT 1 FROM kept k WHERE k.ns=n.nspname AND k.name=c.relname::text AND c.relkind='i')
  UNION ALL SELECT n.nspname,k.conname::text FROM pg_constraint k JOIN pg_namespace n ON n.oid=k.connamespace
   WHERE n.nspname='flowme_private' AND k.conname='tu_push_alarm_device_unique_v1'
  UNION ALL SELECT 'flowme_private',t.tgname::text FROM pg_trigger t WHERE t.tgrelid=to_regclass('flowme_private.tu_push_v1')
    AND t.tgname='tu_alarm_device_generation_v1'
  UNION ALL SELECT 'flowme_private',a.attname::text FROM pg_attribute a WHERE a.attrelid=to_regclass('flowme_private.tu_push_v1')
    AND a.attnum>0 AND NOT a.attisdropped AND a.attname IN ('alarm_device_id','alarm_timed_enabled')
)
SELECT 'new_alarm_objects' AS check_kind, count(*) AS collisions, CASE WHEN count(*)=0 THEN 'PASS' ELSE 'HOLD' END AS status FROM collisions;

-- cron.job는 환경에 따라 소유자 행만 보인다. 다른 작업이 숨겨질 경우 '없음'으로 판정하지 않는다.
-- 기존 command의 CR만 제거한 md5를 내부에서 비교한다. SELECT 결과에 command 또는 cron.job 원행을 넣지 않는다.
-- r5 원칙 1: 03이 11/23 작업을 지운다(되돌리기는 다시 만들지 않는다). 원본 그대로면 PASS, 이미 없으면(90 2부 뒤 다시 설치)
-- PASS_ABSENT, 이름은 같은데 주기·명령·작업자·DB가 다르면 HOLD. 새 tick 이름(flowme-alarm-tick)은 비어 있어야 한다.
WITH jobs AS (SELECT jobname,active,schedule,username,database,
    md5(replace(command,E'\r','')) AS digest,
    lower(command) ~ '(morning[-_]push|morning_claim_v1|tu_alarm_(tick|switch|take)_v1)' AS mentions_sender
  FROM cron.job)
SELECT CASE WHEN NOT row_security_active('cron.job'::regclass) THEN 'PASS' ELSE 'HOLD' END AS catalog_visibility,
  CASE WHEN count(*) FILTER (WHERE jobname='flowme-morning-push')=1 AND
     count(*) FILTER (WHERE jobname='flowme-morning-push' AND active AND schedule='0 23 * * *'
          AND database=current_database() AND username=current_user AND digest='1f43cd1459ef24d0cb5765a04ebd6ecc')=1
     THEN 'PASS' WHEN count(*) FILTER (WHERE jobname='flowme-morning-push')=0 THEN 'PASS_ABSENT' ELSE 'HOLD' END AS original_job,
  CASE WHEN count(*) FILTER (WHERE jobname='flowme-alarm-tick' OR (jobname IS DISTINCT FROM 'flowme-morning-push' AND active AND mentions_sender))=0
     THEN 'PASS' ELSE 'HOLD' END AS new_name_and_other_senders,
  count(*) FILTER (WHERE active AND jobname IS DISTINCT FROM 'flowme-morning-push') AS other_active_jobs
FROM jobs;

-- pg_cron 미설정 시의 기본값은 GMT다. 기존 23 UTC 기준을 유지할 수 있는지 검사한다.
SELECT CASE WHEN coalesce(current_setting('cron.timezone',true),'GMT') IN ('UTC','GMT','Etc/UTC')
            THEN 'PASS' ELSE 'HOLD' END AS cron_timezone;

-- 실제 이름 행의 유무만 검사한다. VAPID 3종은 Edge 환경값이 우선할 수 있어 Vault 부재만으로 판정을 내리지 않는다.
-- URL·cron 토큰은 기존 cron이 Vault에서 직접 참조하므로 필수다. 암복호화·Edge 호출은 하지 않는다.
WITH expected(name,required) AS (VALUES ('flowme_morning_push_url',true),('flowme_morning_push_cron_token',true),
  ('flowme_push_vapid_public',false),('flowme_push_vapid_private',false),('flowme_push_vapid_subject',false))
SELECT e.name, CASE WHEN count(s.name)=1 THEN 'PASS' WHEN count(s.name)=0 AND NOT e.required THEN 'CHECK_EDGE_ENV'
                    ELSE 'HOLD' END AS presence FROM expected e LEFT JOIN vault.secrets s ON s.name=e.name
GROUP BY e.name,e.required ORDER BY e.name;

ROLLBACK;
