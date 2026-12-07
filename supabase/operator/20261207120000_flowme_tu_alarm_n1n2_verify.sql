-- FlowMe 시각 알림 1단계 (N1 아침 시각 + N2 시작 전, 12/7 승인). 읽기 전용 verify (01·02·03 뒤, 전환 전·후).
-- 출처: Codex 설계 초안 sql-drafts/alarm-n1n2 (설계 codex-alarm-n1n2-design-20261207-0046). 적용·예약 전환은 운영자(총괄)가 한다.
-- 01→02→03 적용 뒤, 예약 전환 전과 후에 각각 읽는다. 한 세션에서 처음부터 ROLLBACK까지 실행한다.
-- PASS는 이름·권한·본문 또는 아래 고정 입력에 대한 결과다. 구독 원문, 개인 행, Vault 값, 예약 명령 본문은 출력하지 않는다.
-- N1/N2 발송이나 수신을 시험하는 파일이 아니다. 호출하면 상태를 바꾸는 RPC와 예약 전환 함수는 이름과 권한만 본다.
BEGIN READ ONLY;
SET TRANSACTION ISOLATION LEVEL REPEATABLE READ;
SET LOCAL search_path = pg_catalog;

-- 본문 바뀜 또는 함수 누락에서 아래 예시 실행을 중지한다. CR을 제외한 달러 인용문 본문 전체가 해시 입력이다.
DO $pins$
DECLARE s record; actual text;
BEGIN
  FOR s IN SELECT * FROM (VALUES
    -- PINS_BEGIN
    ('flowme_private.tu_account_clear_v1()', 'dc133fcfb20ccf9932efb49178136188'),
    ('flowme_private.tu_alarm_day_check_v1(uuid,jsonb,date,boolean)', '77095afb906675c4901f420fbaa54476'),
    ('flowme_private.tu_alarm_device_generation_v1()', '6592a0ceda9a0d05d83352fa98cf764b'),
    ('flowme_private.tu_alarm_device_v1(text,jsonb)', 'be87f8b702e48cad726c8f8e3e7f6517'),
    ('flowme_private.tu_alarm_due_v1(text,timestamptz,uuid)', '7935d08f4d3419d5c4a06cf4b7028778'),
    ('flowme_private.tu_alarm_enabled_v1()', '1874b68a3a8c7f8603357694eb6cb89b'),
    ('flowme_private.tu_alarm_finish_v1(uuid,text)', 'ac629b5f3eb6487f223854e92166ccf4'),
    ('flowme_private.tu_alarm_folder_live_v1(uuid,text)', 'a9a151baf7ec68e115c72c71b6f1fcd3'),
    ('flowme_private.tu_alarm_items_v1(uuid,date,date,time)', '24743c50322ba5f6c998302c539f5803'),
    ('flowme_private.tu_alarm_lunar_v1(integer,integer,integer,boolean)', '34a561015dceb8bbd6ba551288f1d08a'),
    ('flowme_private.tu_alarm_matches_v1(uuid,jsonb,date)', '9b48e80aa0e5c982d2fd76d45d6f1813'),
    ('flowme_private.tu_alarm_month_day_v1(jsonb,date)', 'f3c633927d4c0db053dc88a168189396'),
    ('flowme_private.tu_alarm_parents_live_v1(uuid,text,text)', '4207332636b0ed5441ea8a69b9fa4492'),
    ('flowme_private.tu_alarm_prefs_v1(jsonb)', '5eaf4b7d41477645a60f1532be127d10'),
    ('flowme_private.tu_alarm_prepare_v1(uuid)', '30621887c40eb854f5da26e72d99e823'),
    ('flowme_private.tu_alarm_prune_v1()', 'da9c700e125409e116be36c31c51497b'),
    ('flowme_private.tu_alarm_quiet_v1(time,boolean,time,time)', '36a0f25f5a590d3687937ad47c754e24'),
    ('flowme_private.tu_alarm_ready_v1(flowme_private.tu_alarm_log_v1,timestamptz)', 'cd63551e8948b823f8bca64b9187d330'),
    ('flowme_private.tu_alarm_rounds_v1(uuid,date,date)', 'dd42fc850d4ce1d20e708d4c0fc9857a'),
    ('flowme_private.tu_alarm_sending_v1(uuid)', '8e27bd7ed91b96584490b42673d749f8'),
    ('flowme_private.tu_alarm_summary_v1(uuid,date)', 'dd58e0e53aad55cfc37f7ebf010d3b0f'),
    ('flowme_private.tu_alarm_sweep_v1()', 'ce54598630576ad628b95c67f905ca90'),
    ('flowme_private.tu_alarm_switch_v1(boolean)', '388dc572c107eb26c582f77ae984cae1'),
    ('flowme_private.tu_alarm_take_v1(integer,uuid)', 'ea1532710d74b12961d91774c6f7b50f'),
    ('flowme_private.tu_alarm_test_gone_v1(uuid,uuid,timestamptz)', '7e345370b6c9a379936670b56df93ce2'),
    ('flowme_private.tu_alarm_tick_v1()', '817dba266652f3715b8fcc7951090d17'),
    ('flowme_private.tu_dispatch_stage3(jsonb,jsonb)', '6904f43bf34e4d7805321f6cddec379c'),
    ('flowme_private.tu_morning_rows_internal_v1(uuid,date)', '48e3db00a94964f570523d5678f063cc'),
    ('flowme_private.tu_occ_record_version_v1()', 'c1f5aaa923bdcd8e57fb0a66174c08b2'),
    ('flowme_private.tu_push_drop_v1(jsonb)', 'af4a41bc6e443a95826654fc58f57997'),
    ('flowme_private.tu_push_remove_v1(text)', '473a36186cac836ba5666cec281963f4'),
    ('public.flowme_tu_alarm_device_v1(text,jsonb)', 'd603ceb8e1169a3cafaa9fa601e92ea9'),
    ('public.flowme_tu_alarm_enabled_v1()', 'db755fddaf4f54ac638c76e1ed89505a'),
    ('public.flowme_tu_alarm_finish_v1(uuid,text)', 'f9011533af9ca5037ff4fe72161a6e5d'),
    ('public.flowme_tu_alarm_prepare_v1(uuid)', '6ec827bbbe2bb69175317911c82e37dd'),
    ('public.flowme_tu_alarm_prune_v1()', '25e6bf7b6a41d9160a80b300d7dad53d'),
    ('public.flowme_tu_alarm_sending_v1(uuid)', '3a7e4546545a2cb364e7b88f3d2ed434'),
    ('public.flowme_tu_alarm_take_v1(integer,uuid)', '3cc2331efc35c45682efae8dde803555'),
    ('public.flowme_tu_alarm_test_gone_v1(uuid,uuid,timestamptz)', '0270f29f3fec99feef05781e24a3569a')
    -- PINS_END
  ) v(signature,expected) LOOP
    SELECT md5(replace(p.prosrc,E'\r','')) INTO actual FROM pg_proc p WHERE p.oid=to_regprocedure(s.signature);
    -- r2 (item 6 결합): 계정 삭제 검사는 알림만(위 값) 또는 알림+item 6 20261207130000(cc4eb79b…)이다.
    IF s.signature='flowme_private.tu_account_clear_v1()' AND actual='cc4eb79b093e8570ee0561474e17771d' THEN
      RAISE NOTICE 'PASS: tu_account_clear_v1() carries the alarm ledger and item 6 (tu_anchor_series_v1)';
    ELSIF actual IS DISTINCT FROM s.expected THEN
      RAISE EXCEPTION 'HOLD: % md5 expected % observed %', s.signature,s.expected,coalesce(actual,'MISSING');
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS: pinned function bodies';
END
$pins$;

-- 공개 래퍼는 SECURITY INVOKER, 내부 구현은 private 소유자 권한으로 실행한다.
WITH roles AS (SELECT to_regrole('anon') AS anon, to_regrole('authenticated') AS auth, to_regrole('service_role') AS svc),
 policies(suffix,auth_allowed,svc_allowed,impl_lang) AS (VALUES
  ('device_v1(text,jsonb)',true,false,'plpgsql'),('take_v1(integer,uuid)',false,true,'plpgsql'),
  ('prepare_v1(uuid)',false,true,'plpgsql'),('sending_v1(uuid)',false,true,'plpgsql'),('finish_v1(uuid,text)',false,true,'plpgsql'),
  ('test_gone_v1(uuid,uuid,timestamptz)',false,true,'sql'),('enabled_v1()',false,true,'sql'),('prune_v1()',false,true,'plpgsql')),
 expected AS (SELECT r.* ,p.*,n.prefix||p.suffix AS sig,n.definer FROM roles r CROSS JOIN policies p
   CROSS JOIN (VALUES ('public.flowme_tu_alarm_',false),('flowme_private.tu_alarm_',true)) n(prefix,definer))
SELECT e.sig,
  CASE WHEN p.prosecdef=e.definer AND l.lanname=CASE WHEN e.definer THEN e.impl_lang ELSE 'sql' END
     AND has_function_privilege(e.auth,p.oid,'EXECUTE')=e.auth_allowed AND has_function_privilege(e.svc,p.oid,'EXECUTE')=e.svc_allowed
     AND NOT has_function_privilege(e.anon,p.oid,'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
       WHERE a.privilege_type='EXECUTE' AND a.grantee<>p.proowner
         AND a.grantee<>CASE WHEN e.auth_allowed THEN e.auth::oid ELSE e.svc::oid END)
     AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
       WHERE a.privilege_type='EXECUTE' AND a.grantee<>p.proowner AND a.is_grantable)
     AND ('search_path=""'=ANY(p.proconfig) OR 'search_path='=ANY(p.proconfig))
     THEN 'PASS' ELSE 'HOLD' END AS wrapper_and_acl
FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig) LEFT JOIN pg_language l ON l.oid=p.prolang ORDER BY e.sig;

WITH expected(sig,result) AS (VALUES
 ('public.flowme_tu_alarm_device_v1(text,jsonb)','jsonb'),('public.flowme_tu_alarm_take_v1(integer,uuid)','TABLE(token uuid)'),
 ('public.flowme_tu_alarm_prepare_v1(uuid)','jsonb'),('public.flowme_tu_alarm_sending_v1(uuid)','boolean'),('public.flowme_tu_alarm_finish_v1(uuid,text)','boolean'),
 ('public.flowme_tu_alarm_test_gone_v1(uuid,uuid,timestamptz)','void'),('public.flowme_tu_alarm_enabled_v1()','boolean'),('public.flowme_tu_alarm_prune_v1()','void'))
SELECT sig,CASE WHEN pg_get_function_result(to_regprocedure(sig))=result THEN 'PASS' ELSE 'HOLD' END AS rpc_result_shape
FROM expected ORDER BY sig;

WITH expected(sig,definer) AS (VALUES ('flowme_private.tu_dispatch_stage3(jsonb,jsonb)',false),
  ('flowme_private.tu_account_clear_v1()',false),('flowme_private.tu_morning_rows_internal_v1(uuid,date)',true),('flowme_private.tu_occ_record_version_v1()',false)),
roles AS (SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role'))
SELECT s.sig,CASE WHEN p.prosecdef=s.definer AND NOT EXISTS (SELECT 1 FROM roles r WHERE has_function_privilege(r.oid,p.oid,'EXECUTE'))
  AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
  THEN 'PASS' ELSE 'HOLD' END AS original_private_acl FROM expected s LEFT JOIN pg_proc p ON p.oid=to_regprocedure(s.sig) ORDER BY s.sig;

-- r3 규칙 6: 03이 create or replace로 강화한 11/23 두 함수는 권한이 그대로다(remove는 authenticated, drop은 service_role).
WITH expected(sig,auth_exec,svc_exec) AS (VALUES ('flowme_private.tu_push_remove_v1(text)',true,false),
  ('flowme_private.tu_push_drop_v1(jsonb)',false,true)),
roles AS (SELECT to_regrole('anon') AS anon, to_regrole('authenticated') AS auth, to_regrole('service_role') AS svc)
SELECT e.sig,CASE WHEN p.prosecdef AND NOT has_function_privilege(r.anon,p.oid,'EXECUTE')
    AND has_function_privilege(r.auth,p.oid,'EXECUTE')=e.auth_exec AND has_function_privilege(r.svc,p.oid,'EXECUTE')=e.svc_exec
    AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
  THEN 'PASS' ELSE 'HOLD' END AS hardened_push_acl
FROM expected e CROSS JOIN roles r LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig) ORDER BY e.sig;

-- 내부 함수와 운영자 전환은 세 클라이언트 역할/PUBLIC에서 열리지 않아야 한다. 공개 오버로드도 막는다.
WITH api(suffix,private_sig,public_sig) AS (VALUES
 ('device_v1','flowme_private.tu_alarm_device_v1(text,jsonb)','public.flowme_tu_alarm_device_v1(text,jsonb)'),
 ('take_v1','flowme_private.tu_alarm_take_v1(integer,uuid)','public.flowme_tu_alarm_take_v1(integer,uuid)'),
 ('prepare_v1','flowme_private.tu_alarm_prepare_v1(uuid)','public.flowme_tu_alarm_prepare_v1(uuid)'),
 ('sending_v1','flowme_private.tu_alarm_sending_v1(uuid)','public.flowme_tu_alarm_sending_v1(uuid)'),
 ('finish_v1','flowme_private.tu_alarm_finish_v1(uuid,text)','public.flowme_tu_alarm_finish_v1(uuid,text)'),
 ('test_gone_v1','flowme_private.tu_alarm_test_gone_v1(uuid,uuid,timestamptz)','public.flowme_tu_alarm_test_gone_v1(uuid,uuid,timestamptz)'),
 ('enabled_v1','flowme_private.tu_alarm_enabled_v1()','public.flowme_tu_alarm_enabled_v1()'),
 ('prune_v1','flowme_private.tu_alarm_prune_v1()','public.flowme_tu_alarm_prune_v1()')),
roles AS (SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')),
checked AS (SELECT p.*, n.nspname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE (n.nspname='public' AND p.proname::text ~ '^flowme_tu_alarm_') OR (n.nspname='flowme_private' AND p.proname::text ~ '^tu_alarm_'))
SELECT CASE WHEN EXISTS (SELECT 1 FROM checked p WHERE p.nspname='public'
                 AND NOT EXISTS (SELECT 1 FROM api WHERE to_regprocedure(public_sig)=p.oid))
              OR EXISTS (SELECT 1 FROM checked p WHERE p.nspname='flowme_private'
                 AND NOT EXISTS (SELECT 1 FROM api WHERE to_regprocedure(private_sig)=p.oid)
                 AND (EXISTS (SELECT 1 FROM roles r WHERE has_function_privilege(r.oid,p.oid,'EXECUTE'))
                   OR EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
                              WHERE a.grantee=0 AND a.privilege_type='EXECUTE')))
            THEN 'HOLD' ELSE 'PASS' END AS internal_function_access;

WITH checked(name) AS (VALUES ('tu_alarm_log_v1'),('tu_alarm_control_v1'),('tu_push_v1')),
roles AS (SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role'))
SELECT checked.name,
  CASE WHEN relkind='r' AND relrowsecurity AND relforcerowsecurity AND NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid=c.oid)
     AND NOT EXISTS (SELECT 1 FROM roles r WHERE has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')) THEN 'PASS' ELSE 'HOLD' END AS rls_and_roles
FROM checked LEFT JOIN pg_class c ON c.oid=to_regclass('flowme_private.' || checked.name) ORDER BY checked.name;

WITH expected(tab,col,typ,not_null) AS (VALUES
 ('tu_push_v1','alarm_device_id','uuid',true),('tu_push_v1','alarm_timed_enabled','boolean',true),
 ('tu_alarm_control_v1','enabled','boolean',true),('tu_alarm_control_v1','turned_on_at','timestamptz',false),
 ('tu_alarm_log_v1','prepared_digest','text',false),
 ('tu_alarm_log_v1','owner_id','uuid',true),('tu_alarm_log_v1','device_id','uuid',true),('tu_alarm_log_v1','endpoint_key','uuid',true),
 ('tu_alarm_log_v1','kind','text',true),('tu_alarm_log_v1','item_key','text',true),
 ('tu_alarm_log_v1','round_day','date',true),('tu_alarm_log_v1','start_min','smallint',true),
 ('tu_alarm_log_v1','fire_at','timestamptz',true),('tu_alarm_log_v1','expires_at','timestamptz',true),
 ('tu_alarm_log_v1','created_at','timestamptz',true),('tu_alarm_log_v1','state','text',true),('tu_alarm_log_v1','lease_token','uuid',false),
 ('tu_alarm_log_v1','subscription_version','timestamptz',false),('tu_alarm_log_v1','lease_claim','uuid',false))
SELECT e.tab,e.col, CASE WHEN a.atttypid=to_regtype(e.typ) AND a.attnotnull=e.not_null THEN 'PASS' ELSE 'HOLD' END AS schema_contract
FROM expected e LEFT JOIN pg_attribute a ON a.attrelid=to_regclass('flowme_private.'||e.tab) AND a.attname=e.col
   AND a.attnum>0 AND NOT a.attisdropped ORDER BY e.tab,e.col;

-- r5 원칙 1·4: 08:00 호환 경로와 첫날 보충의 열(legacy, enabled_at, 11/23 작업 보관)은 없다.
SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attnum>0 AND NOT a.attisdropped
   AND ((a.attrelid=to_regclass('flowme_private.tu_alarm_control_v1') AND a.attname IN ('enabled_at','old_job_id','old_command'))
     OR (a.attrelid=to_regclass('flowme_private.tu_alarm_log_v1') AND a.attname='legacy')))
  AND to_regprocedure('flowme_private.tu_alarm_tick_v1(text)') IS NULL
  AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname IN ('public','flowme_private') AND p.proname::text ~ 'alarm_legacy_')
  THEN 'PASS' ELSE 'HOLD' END AS one_send_path_objects;

WITH expected(col,expr) AS (VALUES ('alarm_timed_enabled','false'),('alarm_device_id','gen_random_uuid()'))
SELECT e.col,CASE WHEN pg_get_expr(d.adbin,d.adrelid)=e.expr THEN 'PASS' ELSE 'HOLD' END AS subscription_default
FROM expected e LEFT JOIN pg_attribute a ON a.attrelid=to_regclass('flowme_private.tu_push_v1') AND a.attname=e.col AND NOT a.attisdropped
LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum ORDER BY e.col;

SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid=to_regclass('flowme_private.tu_alarm_log_v1')
  AND a.attnum>0 AND NOT a.attisdropped AND a.attname IN ('endpoint','p256dh','auth','title','body','content','payload','subscription'))
  THEN 'PASS' ELSE 'HOLD' END AS no_push_content_columns_in_log;

WITH keys AS (SELECT k.conrelid,k.contype,k.confrelid,k.confdeltype,k.convalidated,
   ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY x(n,pos)
     JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=x.n ORDER BY x.pos) AS src_cols,
   ARRAY(SELECT a.attname::text FROM unnest(k.confkey) WITH ORDINALITY x(n,pos)
     JOIN pg_attribute a ON a.attrelid=k.confrelid AND a.attnum=x.n ORDER BY x.pos) AS dst_cols
   FROM pg_constraint k WHERE k.conrelid IN (to_regclass('flowme_private.tu_alarm_log_v1'),to_regclass('flowme_private.tu_push_v1')))
SELECT CASE WHEN EXISTS (SELECT 1 FROM keys WHERE conrelid=to_regclass('flowme_private.tu_alarm_log_v1') AND convalidated AND contype='p'
   AND src_cols=ARRAY['owner_id','endpoint_key','kind','item_key','round_day','start_min']) THEN 'PASS' ELSE 'HOLD' END AS per_endpoint_event_key,
 CASE WHEN EXISTS (SELECT 1 FROM keys WHERE conrelid=to_regclass('flowme_private.tu_alarm_log_v1') AND convalidated AND contype='f'
   AND src_cols=ARRAY['owner_id'] AND confrelid=to_regclass('flowme_private.tu_accounts_v1') AND dst_cols=ARRAY['owner_id'] AND confdeltype='c')
   THEN 'PASS' ELSE 'HOLD' END AS erase_account_cascade,
 CASE WHEN EXISTS (SELECT 1 FROM keys WHERE conrelid=to_regclass('flowme_private.tu_push_v1') AND convalidated AND contype='u'
   AND src_cols=ARRAY['alarm_device_id']) THEN 'PASS' ELSE 'HOLD' END AS unique_device,
 CASE WHEN EXISTS (SELECT 1 FROM keys WHERE conrelid=to_regclass('flowme_private.tu_alarm_log_v1') AND convalidated AND contype='u'
   AND src_cols=ARRAY['lease_token']) THEN 'PASS' ELSE 'HOLD' END AS unique_lease;

-- r5 P2-18 (Codex r4): 이름과 테이블만이 아니라 열 순서·정렬·INCLUDE·WHERE까지 정의 전체(pg_get_indexdef)를 비교한다.
-- 기대 문자열은 search_path=pg_catalog에서 PostgreSQL이 다시 쓴 형태다(IN은 = ANY(ARRAY[...]), 문자열은 ::text).
WITH ins(name,tab,def) AS (VALUES
 ('tu_alarm_occ_day_ix_v1','tu_occurrences_v1','CREATE INDEX tu_alarm_occ_day_ix_v1 ON flowme_private.tu_occurrences_v1 USING btree (owner_id, day, repeat_id) WHERE (deleted_at IS NULL)'),
 ('tu_alarm_round_done_ix_v1','tu_occurrences_v1','CREATE INDEX tu_alarm_round_done_ix_v1 ON flowme_private.tu_occurrences_v1 USING btree (owner_id, repeat_id, day DESC) INCLUDE (done_on) WHERE ((status = ''done''::text) AND (deleted_at IS NULL))'),
 ('tu_alarm_pending_ix_v1','tu_alarm_log_v1','CREATE INDEX tu_alarm_pending_ix_v1 ON flowme_private.tu_alarm_log_v1 USING btree (next_try, fire_at) WHERE (state = ANY (ARRAY[''queued''::text, ''leased''::text]))'),
 ('tu_alarm_expiry_ix_v1','tu_alarm_log_v1','CREATE INDEX tu_alarm_expiry_ix_v1 ON flowme_private.tu_alarm_log_v1 USING btree (expires_at) WHERE (state = ANY (ARRAY[''queued''::text, ''leased''::text, ''posting''::text]))'),
 ('tu_alarm_carry_ix_v1','tu_alarm_log_v1','CREATE INDEX tu_alarm_carry_ix_v1 ON flowme_private.tu_alarm_log_v1 USING btree (owner_id, carry_day) WHERE (state = ''quiet''::text)'),
 ('tu_alarm_retention_ix_v1','tu_alarm_log_v1','CREATE INDEX tu_alarm_retention_ix_v1 ON flowme_private.tu_alarm_log_v1 USING btree (created_at)'),
 ('tu_alarm_claim_ix_v1','tu_alarm_log_v1','CREATE INDEX tu_alarm_claim_ix_v1 ON flowme_private.tu_alarm_log_v1 USING btree (lease_claim) WHERE (state = ''leased''::text)'),
 ('tu_alarm_task_clock_ix_v1','tu_tasks_v1','CREATE INDEX tu_alarm_task_clock_ix_v1 ON flowme_private.tu_tasks_v1 USING btree (owner_id, do_date, do_time) WHERE ((status = ''open''::text) AND (deleted_at IS NULL) AND (do_unit = ''day''::text) AND (do_time IS NOT NULL))'),
 ('tu_alarm_template_clock_ix_v1','tu_repeats_v1','CREATE INDEX tu_alarm_template_clock_ix_v1 ON flowme_private.tu_repeats_v1 USING btree (owner_id, "time") WHERE ((deleted_at IS NULL) AND ("time" IS NOT NULL))'),
 ('tu_alarm_override_clock_ix_v1','tu_occurrences_v1','CREATE INDEX tu_alarm_override_clock_ix_v1 ON flowme_private.tu_occurrences_v1 USING btree (owner_id, day, "time") WHERE ((deleted_at IS NULL) AND (status = ''open''::text) AND ("time" IS NOT NULL))'))
SELECT ins.name,CASE WHEN i.indisvalid AND i.indisready AND i.indislive AND i.indrelid=to_regclass('flowme_private.'||ins.tab)
    AND pg_get_indexdef(i.indexrelid)=ins.def
  THEN 'PASS' ELSE 'HOLD' END AS index_definition FROM ins LEFT JOIN pg_index i ON i.indexrelid=to_regclass('flowme_private.'||ins.name) ORDER BY ins.name;

WITH checks(name,tab,proc) AS (VALUES
 ('tu_alarm_device_generation_v1','tu_push_v1','tu_alarm_device_generation_v1()'),
 ('tu_occ_record_version_v1','tu_occurrences_v1','tu_occ_record_version_v1()'))
SELECT c.name,CASE WHEN t.tgenabled IN ('O','A') AND NOT t.tgisinternal AND t.tgfoid=to_regprocedure('flowme_private.'||c.proc)
         THEN 'PASS' ELSE 'HOLD' END AS enabled_trigger
FROM checks c LEFT JOIN pg_trigger t ON t.tgrelid=to_regclass('flowme_private.'||c.tab) AND t.tgname=c.name ORDER BY c.name;

-- 입력은 알림 설정 JSON 자체다. 기존 사용자 정의 시각과 분 값도 고른다.
WITH fixture(label,j,m,mt,t,lead,q,qf,qt) AS (VALUES
 ('missing',NULL::jsonb,true,time '08:00',true,10,true,time '22:00',time '07:00'),
 ('invalid',jsonb '{"morning":"false","morningTime":"25:00","leadMinutes":2.5,"quietTo":"24:60"}',true,time '08:00',true,10,true,time '22:00',time '07:00'),
 ('existing',jsonb '{"morning":false,"morningTime":"07:32","timed":false,"leadMinutes":0,"quiet":false,"quietFrom":"15:15","quietTo":"16:45"}',false,time '07:32',false,0,false,time '15:15',time '16:45'),
 ('prior_day',jsonb '{"leadMinutes":1440}',true,time '08:00',true,1440,true,time '22:00',time '07:00'))
SELECT f.label,CASE WHEN (p.morning,p.morning_time,p.timed,p.lead_min,p.quiet,p.quiet_from,p.quiet_to)
  IS NOT DISTINCT FROM (f.m,f.mt,f.t,f.lead,f.q,f.qf,f.qt) THEN 'PASS' ELSE 'HOLD' END AS preferences
FROM fixture f LEFT JOIN LATERAL flowme_private.tu_alarm_prefs_v1(f.j) p ON true ORDER BY f.label;

WITH fixture(label,at_time,enabled,qfrom,qto,expected) AS (VALUES
 ('late_start',time '22:00',true,time '22:00',time '07:00',true), ('early_inside',time '06:59',true,time '22:00',time '07:00',true),
 ('early_end',time '07:00',true,time '22:00',time '07:00',false), ('late_before',time '21:59',true,time '22:00',time '07:00',false),
 ('daytime_inside',time '12:12',true,time '12:00',time '12:15',true), ('daytime_end',time '12:15',true,time '12:00',time '12:15',false),
 ('all_day',time '14:42',true,time '09:00',time '09:00',true),('off',time '03:00',false,time '22:00',time '07:00',false))
SELECT label,CASE WHEN flowme_private.tu_alarm_quiet_v1(at_time,enabled,qfrom,qto) IS NOT DISTINCT FROM expected THEN 'PASS' ELSE 'HOLD' END AS quiet
FROM fixture ORDER BY label;

-- 사용자 레코드에 의존하지 않는 반복 달력 예시. 완료 후 간격 규칙은 아래 별도 합성 계정 시험에 둔다.
WITH fixture(label,rule,start_day,ends,probe,expected) AS (VALUES
 ('monthly_clamp',jsonb '{"freq":"monthly","month_day":31}',date '2026-01-31',jsonb '{"kind":"count","count":2}',date '2026-02-28',true),
 ('monthly_count_stop',jsonb '{"freq":"monthly","month_day":31}',date '2026-01-31',jsonb '{"kind":"count","count":2}',date '2026-03-31',false),
 ('weekly_mon',jsonb '{"freq":"weekly","weekdays":[1,3]}',date '2026-12-01',jsonb '{"kind":"none"}',date '2026-12-07',true),
 ('weekly_tue',jsonb '{"freq":"weekly","weekdays":[1,3]}',date '2026-12-01',jsonb '{"kind":"none"}',date '2026-12-08',false),
 ('fifth_weekday',jsonb '{"freq":"monthly","nth":{"week":5,"weekday":1}}',date '2026-03-01',jsonb '{"kind":"none"}',date '2026-03-30',true),
 ('no_fifth_weekday',jsonb '{"freq":"monthly","nth":{"week":5,"weekday":1}}',date '2026-03-01',jsonb '{"kind":"none"}',date '2026-04-27',false),
 ('daily_from_plan',jsonb '{"freq":"daily","interval":3,"from":"plan"}',date '2026-12-01',jsonb '{"kind":"none"}',date '2026-12-07',true),
 ('until_inclusive',jsonb '{"freq":"daily"}',date '2026-12-01',jsonb '{"kind":"until","date":"2026-12-06"}',date '2026-12-06',true),
 ('after_until',jsonb '{"freq":"daily"}',date '2026-12-01',jsonb '{"kind":"until","date":"2026-12-06"}',date '2026-12-07',false),
 ('year_multi',jsonb '{"freq":"yearly","months":[3,6,9,12],"month_day":1}',date '2026-01-01',jsonb '{"kind":"none"}',date '2026-06-01',true),
 ('before_start',jsonb '{"freq":"daily"}',date '2026-12-09',jsonb '{"kind":"none"}',date '2026-12-08',false))
SELECT label,CASE WHEN flowme_private.tu_alarm_matches_v1('00000000-0000-0000-0000-000000000000'::uuid,
       jsonb_build_object('id','fixed-example','start_date',start_day,'rule',rule,'ends',ends),probe)
       IS NOT DISTINCT FROM expected THEN 'PASS' ELSE 'HOLD' END AS recurrence FROM fixture ORDER BY label;

SELECT CASE WHEN flowme_private.tu_alarm_lunar_v1(2025,6,1,true)=date '2025-07-25'
    AND flowme_private.tu_alarm_lunar_v1(2050,11,18,false)=date '2050-12-31'
    AND flowme_private.tu_alarm_lunar_v1(2050,11,19,false) IS NULL THEN 'PASS' ELSE 'HOLD' END AS lunar_boundaries;

-- KST 고정 시계 계산. 앱이 닫힌 상태의 운영 시각과 실제 전달은 별도 검증한다.
WITH fixture(label,start_at,lead,expected) AS (VALUES
  ('same_day',timestamp '2026-12-07 14:00',10,timestamptz '2026-12-07 04:50:00+00'),
  ('prior_kst_day',timestamp '2026-12-08 00:05',10,timestamptz '2026-12-07 14:55:00+00'))
SELECT label,CASE WHEN (start_at AT TIME ZONE 'Asia/Seoul')-make_interval(mins=>lead)=expected THEN 'PASS' ELSE 'HOLD' END AS kst_clock
FROM fixture ORDER BY label;

-- 5분 작업은 직전 경계 제외·현재 시각 포함이다. 한 분도 앞서 보내지 않고 자정 양쪽을 다룬다.
WITH fixture(label,due,tick,expected) AS (VALUES
 ('too_early',timestamp '2026-12-07 07:32',timestamp '2026-12-07 07:30',false),
 ('first_eligible',timestamp '2026-12-07 07:32',timestamp '2026-12-07 07:35',true),
 ('on_tick',timestamp '2026-12-07 07:35',timestamp '2026-12-07 07:35',true),
 ('prior_boundary',timestamp '2026-12-07 07:30',timestamp '2026-12-07 07:35',false),
 ('prior_kst_date',timestamp '2026-12-07 23:59',timestamp '2026-12-08 00:00',true))
SELECT label,CASE WHEN (due>tick-interval '5 minutes' AND due<=tick)=expected THEN 'PASS' ELSE 'HOLD' END AS morning_window_arithmetic
FROM fixture ORDER BY label;

-- r5 원칙 4 (Codex r4 P1-3, P1-8): 첫날 보충은 없다. 켜기 전에 지난 시각은 그날 보내지 않고, 다음 날부터 위 5분 창으로만 보낸다.
-- r6 (Codex r5 7): tick은 위 5분 창에 더해 발송 시각이 켠 시각(turned_on_at) 이상인 것만 넣는다. 04:30 요약, 04:32 tick:
-- 04:31에 켰으면 0건, 04:30에 켰으면 1건, 04:29에 켰으면 1건. 아래 식은 tick의 조건(d.fire_at>=on_at)과 같다.
WITH fixture(label,due,turned_on,tick,expected) AS (VALUES
 ('on_after_due',timestamp '2026-12-08 04:30',timestamp '2026-12-08 04:31',timestamp '2026-12-08 04:32',false),
 ('on_at_due',timestamp '2026-12-08 04:30',timestamp '2026-12-08 04:30',timestamp '2026-12-08 04:32',true),
 ('on_before_due',timestamp '2026-12-08 04:30',timestamp '2026-12-08 04:29',timestamp '2026-12-08 04:32',true),
 ('next_day',timestamp '2026-12-09 04:30',timestamp '2026-12-08 04:31',timestamp '2026-12-09 04:32',true))
SELECT label,CASE WHEN (due>tick-interval '5 minutes' AND due<=tick AND due>=turned_on)=expected THEN 'PASS' ELSE 'HOLD' END AS first_day_rule
FROM fixture ORDER BY label;

-- 예약 전환을 하지 않는다. r5 원칙 1: 11/23 아침 작업은 없어야 하고, 꺼져 있으면 tick도 없다(아무것도 보내지 않음),
-- 켜져 있으면 분 단위 tick 하나만 있다. 같은 스냅샷에서 이름·주기·명령 해시·작업자·DB를 비교한다.
-- r6 (Codex r5 6): OFF 판정에는 시험 알림 경로도 들어간다. 기기 함수의 test 분기가 스위치를 먼저 보아야(꺼져 있으면
-- not-ready) PASS_OFF_NOTHING_SENT다. 켠 상태는 켠 시각(turned_on_at)이 적혀 있어야 PASS_ON_ONE_TICK이다.
WITH jobs AS (SELECT jobid,jobname,username,database,schedule,active,md5(replace(command,E'\r','')) AS digest,
    lower(command) ~ '(morning[-_]push|morning_claim_v1|tu_alarm_(tick|switch|take)_v1)' AS mentions_sender FROM cron.job),
state AS (SELECT enabled,turned_on_at FROM flowme_private.tu_alarm_control_v1 WHERE singleton),
test_gate AS (SELECT coalesce(bool_and(position($gate$if action='test' then
    if not flowme_private.tu_alarm_enabled_v1() then return '{"ok":false,"reason":"not-ready"}'; end if;$gate$ IN replace(p.prosrc,E'\r',''))>0),false) AS ok
  FROM pg_proc p WHERE p.oid=to_regprocedure('flowme_private.tu_alarm_device_v1(text,jsonb)')),
numbers AS (SELECT count(*) FILTER (WHERE jobname='flowme-morning-push') AS morning_count,
  count(*) FILTER (WHERE jobname='flowme-alarm-tick') AS tick_count,
  count(*) FILTER (WHERE active AND jobname IS DISTINCT FROM 'flowme-alarm-tick' AND mentions_sender) AS suspected_extra FROM jobs)
SELECT CASE WHEN row_security_active('cron.job'::regclass) OR (SELECT count(*) FROM state)<>1 OR n.suspected_extra<>0 OR n.morning_count<>0
    OR coalesce(current_setting('cron.timezone',true),'GMT') NOT IN ('UTC','GMT','Etc/UTC') THEN 'HOLD'
   WHEN NOT s.enabled AND n.tick_count=0 AND g.ok THEN 'PASS_OFF_NOTHING_SENT'
   WHEN s.enabled AND s.turned_on_at IS NOT NULL AND n.tick_count=1 AND g.ok AND EXISTS (SELECT 1 FROM jobs t WHERE t.jobname='flowme-alarm-tick' AND t.active
       AND t.database=current_database() AND t.username=current_user AND t.schedule='* * * * *'
       AND t.digest=md5('select flowme_private.tu_alarm_tick_v1();')) THEN 'PASS_ON_ONE_TICK'
   ELSE 'HOLD' END AS schedule_stage FROM numbers n LEFT JOIN state s ON true CROSS JOIN test_gate g;

-- 별도 승인된 합성 DB/계정에서만 시험할 상태 변경 항목. 이 파일은 실행하지 않는다.
-- · 끝냄·삭제·시각 이동/제거·되돌리기 직후, claim 직후 편집, 이전 알림 0건과 새 시각 1건 확인.
-- · 반복 규칙 전부, 완료일 기준 간격, 이번만 시간 없음/시각 변경 및 알림 true·false·null·생략, 원본 유지와 적용/취소 순서.
-- · 구버전 occ.put, 현 recVer, 같은 그룹 동시 편집 충돌, 새 버전 undo와 구버전 undo 거절/호환 정책.
-- · r5 원칙 2: 편집기를 버전 6에서 열고 다른 기기가 8을 만든 뒤 저장 → base 6으로 가서 거절(exists). 조용한 시간 시작만 바꾸면
--   끝 시각은 보내지 않는다. 계정 설정 실행 취소는 새 base의 settings.set이라 그 사이 다른 기기의 값을 거절로 남긴다.
-- · 가입 기기 2대/꺼진 기기 1대, 계정 전환, 조회 실패 끄기, 최신 구독과 예전 410 경쟁, 대상 기기에서만 시험.
-- · 두 기기 중 하나를 끄면 그 기기의 on/timedDevice만 false다.
-- · 07:32 요약, 13:50 N2, 중복 틱/리스 만료/외부 수락 불명, 429 이후 재시도, 30일 삭제와 계정 탈퇴.
-- · 하루 종일 조용함, 야간 누락분의 다음 아침 요약, 중복 합산 방지, 요약 하루 한 번·N2 여러 건.
-- · r5 원칙 1: 03 적용 직후 11/23 작업 0개·tick 0개(발송 0건), switch(true) 뒤 tick 1개, switch(false) 뒤 다시 0개(아침 요약도 0건).
-- · r5 원칙 3: prepare 뒤 sending 전에 할 일 완료·삭제·notify_off·계정 알림 끄기·조용한 시간·구독 키 갱신 → sending false, POST 0회.
--   sending 표시 뒤 POST 응답 없음 → unknown, 다시 보내지 않음. 수락 뒤 finish 실패 → Edge 집계 accepted-unrecorded.
--   요약 수락 직후 같은 브라우저가 기기를 껐다 켜도(새 기기 UUID, 같은 endpoint) 그날 두 번째 요약 0건.
-- · r5 원칙 4: 05:40에 켠 날, 예전 화면이 저장한 04:30 요약은 그날 0건이고 다음 날 04:30에 1건. 05:50 이후 켜기는 HOLD.
-- · r3: endpoint 없는 tu_push_remove_v1은 0건 삭제(endpoint-required), 버전 없는 tu_push_drop_v1은 0건 삭제.
-- · r6 (Codex r5 5): 할 일 둘로 요약을 prepare한 뒤 하나를 지우면 sending false, POST 0회, 그 행은 stale(그날 요약 없음).
-- · r6 (Codex r5 6): switch(false) 뒤 시험 버튼 → not-ready, POST 0회. switch(true) 뒤 → 1회.
-- · r6 (Codex r5 7): 04:30 요약, 04:31에 켜고 04:32 tick → 0건. 04:30에 켠 경우는 1건.
-- · r6 (Codex r5 10): 기록이 있는 상태에서 switch(false) → 원장 0행. 다시 켜도 지난 시각은 위 켠 시각 비교로 0건.
ROLLBACK;
