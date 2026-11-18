-- Entire file is a rollback-only rehearsal for an approved disposable verification database with the reviewed TU SQL.
-- Requires M2/M3/M5 and the stage 4 RPC/guard. A provisioned signing table stops this before any fixture is created.
-- The generated fixture comes from stage4FullFixture(), including the normal two-question preview, server checks and native row materializer.
begin;
set local lock_timeout='2s';
set local statement_timeout='60s';

-- This fixture has strings, booleans and small integers. Match the application's compact JSON and sorted object keys.
create function pg_temp.stage4_fixture_text(item jsonb) returns text language plpgsql immutable security invoker set search_path=''
as $text$
begin
  case jsonb_typeof(item)
    when 'object' then return '{'||coalesce((select string_agg(to_jsonb(k)::text||':'||pg_temp.stage4_fixture_text(v),',' order by k collate pg_catalog."C") from jsonb_each(item) e(k,v)),'')||'}';
    when 'array' then return '['||coalesce((select string_agg(pg_temp.stage4_fixture_text(v),',' order by pos) from jsonb_array_elements(item) with ordinality e(v,pos)),'')||']';
    else return item::text;
  end case;
end;
$text$;

create function pg_temp.stage4_fixture_rpc(request_body jsonb, fixture_key bytea)
returns jsonb language plpgsql volatile security invoker set search_path=''
as $rpc$
declare mode text:=request_body->>'kind';raw_text text:=pg_temp.stage4_fixture_text(request_body);domain_name text;ticket text;reply jsonb;
begin
  domain_name:=case mode when 'commit' then 'commit' else 'action' end;
  ticket:=encode(extensions.hmac(convert_to(auth.uid()::text||E'\nflowme-tu-migrate-'||domain_name||E'/1\n'||raw_text,'UTF8'),fixture_key,'sha256'),'hex');
  set local role authenticated;
  case
    when mode='commit' then reply:=public.flowme_tu_migrate_commit_v1(raw_text,ticket);
    when mode in ('review','return','device') then reply:=public.flowme_tu_migrate_action_v1(raw_text,ticket);
    when mode='pull' then reply:=public.flowme_tu_pull_v1(0,500);
    else reply:=public.flowme_tu_migrate_read_v1(mode);
  end case;
  reset role;
  return reply;
exception when others then reset role;raise;
end;
$rpc$;

do $full$
declare fixture jsonb:=$fixture_json${"space":{"text":{"version":11,"documents":[{"id":"dry-a","title":"같은 합성 문서","folder":"미분류","folderId":"folder-unfiled","lines":[{"id":"dry-a-0","text":"[2099-11-18]"},{"id":"dry-a-1","text":"날짜 메모"},{"id":"dry-a-2","text":"- /시험 폴더"},{"id":"dry-a-3","text":"  - [ ] 부모 작업"},{"id":"dry-a-4","text":"    - 메모: 두 칸  유지"},{"id":"dry-a-5","text":"    - [x] 딸린 작업"},{"id":"dry-a-6","text":"- [x] 별도로 끝낸 일"},{"id":"dry-a-7","text":"[미정]"},{"id":"dry-a-8","text":"- [ ] 날짜 없는 일"}]},{"id":"dry-b","title":"같은 합성 문서","folder":"미분류","folderId":"folder-unfiled","lines":[{"id":"dry-b-0","text":"[2099-11-18]"},{"id":"dry-b-1","text":"날짜 메모"},{"id":"dry-b-2","text":"- /시험 폴더"},{"id":"dry-b-3","text":"  - [ ] 부모 작업"},{"id":"dry-b-4","text":"    - 메모: 두 칸  유지"},{"id":"dry-b-5","text":"    - [x] 딸린 작업"},{"id":"dry-b-6","text":"- [x] 별도로 끝낸 일"},{"id":"dry-b-7","text":"[미정]"},{"id":"dry-b-8","text":"- [ ] 날짜 없는 일"}]}],"flows":[],"folders":[{"id":"folder-unfiled","title":"미분류","parentId":null},{"id":"fixture-folder","title":"시험 폴더","parentId":null},{"id":"target-folder","title":"다른 시험 폴더","parentId":null}],"bindings":[],"taskScopes":{"dry-a-3":"folder-unfiled","dry-a-6":"target-folder","dry-a-8":"target-folder","dry-b-3":"folder-unfiled","dry-b-6":"folder-unfiled","dry-b-8":"folder-unfiled"},"itemScopes":{"dry-a-3":"folder-unfiled","dry-a-5":"folder-unfiled","dry-a-6":"target-folder","dry-a-8":"target-folder","dry-b-3":"folder-unfiled","dry-b-5":"folder-unfiled","dry-b-6":"folder-unfiled","dry-b-8":"folder-unfiled"},"progressRecords":[{"taskId":"dry-a-3","date":"2099-11-17","percent":35}]},"archivedDocumentIds":[],"copies":[],"savedBindings":[],"draftRevisions":[],"participationDrafts":[],"publicationDrafts":[],"publications":[],"position":{"documentId":null,"lineId":null,"start":0,"end":0,"scrollTop":0},"timelineOrders":{},"legacySnapshot":null,"legacyQuickItemLines":{},"legacyTimelinePolicies":{},"retentionDocuments":{},"creatorDraftImports":[]},"answers":{"documents":[{"pair":["dry-a","dry-b"],"keep":"dry-a"}],"pendingFolders":"match"},"deviceLines":[{"doc_id":"dry-a","line_index":3,"raw":"기기에서만 써 둔 날짜 글"},{"doc_id":"dry-a","line_index":3,"raw":"기기에서만 써 둔 폴더 글"}],"plan":{"rulesVersion":1,"ledger":[{"doc_id":"dry-a","line_index":0,"line_id":"dry-a-0","raw":"[2099-11-18]","kind":"date-header","dest":"none","dest_id":null},{"doc_id":"dry-a","line_index":1,"line_id":"dry-a-1","raw":"날짜 메모","kind":"day-memo","dest":"day-memo","dest_id":"mig-memo-26d1de91658a79b6d6d267cc5b928d0ededa80b7e36c54e6199e1a2f4d094019"},{"doc_id":"dry-a","line_index":2,"line_id":"dry-a-2","raw":"- /시험 폴더","kind":"folder-name-line","dest":"folder","dest_id":"fixture-folder"},{"doc_id":"dry-a","line_index":3,"line_id":"dry-a-3","raw":"  - [ ] 부모 작업","kind":"task","dest":"task","dest_id":"dry-a-3","note":"matched-folder-name"},{"doc_id":"dry-a","line_index":4,"line_id":"dry-a-4","raw":"    - 메모: 두 칸  유지","kind":"task-memo","dest":"task-memo","dest_id":"dry-a-3","dest_field":"memo"},{"doc_id":"dry-a","line_index":5,"line_id":"dry-a-5","raw":"    - [x] 딸린 작업","kind":"subtask","dest":"subtask","dest_id":"dry-a-5","note":"matched-folder-name"},{"doc_id":"dry-a","line_index":6,"line_id":"dry-a-6","raw":"- [x] 별도로 끝낸 일","kind":"task","dest":"task","dest_id":"dry-a-6"},{"doc_id":"dry-a","line_index":7,"line_id":"dry-a-7","raw":"[미정]","kind":"date-header","dest":"none","dest_id":null},{"doc_id":"dry-a","line_index":8,"line_id":"dry-a-8","raw":"- [ ] 날짜 없는 일","kind":"task","dest":"task","dest_id":"dry-a-8"},{"doc_id":"dry-b","line_index":0,"line_id":"dry-b-0","raw":"[2099-11-18]","kind":"duplicate-document","dest":"none","dest_id":null,"note":"dry-a"},{"doc_id":"dry-b","line_index":1,"line_id":"dry-b-1","raw":"날짜 메모","kind":"duplicate-document","dest":"none","dest_id":null,"note":"dry-a"},{"doc_id":"dry-b","line_index":2,"line_id":"dry-b-2","raw":"- /시험 폴더","kind":"duplicate-document","dest":"none","dest_id":null,"note":"dry-a"},{"doc_id":"dry-b","line_index":3,"line_id":"dry-b-3","raw":"  - [ ] 부모 작업","kind":"duplicate-document","dest":"none","dest_id":null,"note":"dry-a"},{"doc_id":"dry-b","line_index":4,"line_id":"dry-b-4","raw":"    - 메모: 두 칸  유지","kind":"duplicate-document","dest":"none","dest_id":null,"note":"dry-a"},{"doc_id":"dry-b","line_index":5,"line_id":"dry-b-5","raw":"    - [x] 딸린 작업","kind":"duplicate-document","dest":"none","dest_id":null,"note":"dry-a"},{"doc_id":"dry-b","line_index":6,"line_id":"dry-b-6","raw":"- [x] 별도로 끝낸 일","kind":"duplicate-document","dest":"none","dest_id":null,"note":"dry-a"},{"doc_id":"dry-b","line_index":7,"line_id":"dry-b-7","raw":"[미정]","kind":"duplicate-document","dest":"none","dest_id":null,"note":"dry-a"},{"doc_id":"dry-b","line_index":8,"line_id":"dry-b-8","raw":"- [ ] 날짜 없는 일","kind":"duplicate-document","dest":"none","dest_id":null,"note":"dry-a"}],"tasks":[{"id":"dry-a-3","parent_id":null,"folder_id":"fixture-folder","title":"부모 작업","memo":"두 칸  유지","status":"open","percent":35,"done_on":null,"do_unit":"day","do_date":"2099-11-18","do_time":null,"due_date":null,"wait_since":null,"sort_key":"000000","first_date":null,"postpone_count":0,"origin":{"legacy":{"doc_id":"dry-a","line_index":3}}},{"id":"dry-a-5","parent_id":"dry-a-3","folder_id":"fixture-folder","title":"딸린 작업","memo":null,"status":"done","percent":100,"done_on":null,"do_unit":"day","do_date":"2099-11-18","do_time":null,"due_date":null,"wait_since":null,"sort_key":"000001","first_date":null,"postpone_count":0,"origin":{"legacy":{"doc_id":"dry-a","line_index":5}}},{"id":"dry-a-6","parent_id":null,"folder_id":"target-folder","title":"별도로 끝낸 일","memo":null,"status":"done","percent":100,"done_on":null,"do_unit":"day","do_date":"2099-11-18","do_time":null,"due_date":null,"wait_since":null,"sort_key":"000000","first_date":null,"postpone_count":0,"origin":{"legacy":{"doc_id":"dry-a","line_index":6}}},{"id":"dry-a-8","parent_id":null,"folder_id":"target-folder","title":"날짜 없는 일","memo":null,"status":"open","percent":0,"done_on":null,"do_unit":"none","do_date":null,"do_time":null,"due_date":null,"wait_since":null,"sort_key":"000000","first_date":null,"postpone_count":0,"origin":{"legacy":{"doc_id":"dry-a","line_index":8}}}],"folders":[{"id":"fixture-folder","title":"시험 폴더","parent_id":null,"sort_key":"000000","color":null,"icon":null},{"id":"target-folder","title":"다른 시험 폴더","parent_id":null,"sort_key":"000001","color":null,"icon":null}],"dayRecords":[{"task_id":"dry-a-3","day":"2099-11-17","percent":35,"source":"migration","memo":null,"do_time":null,"done_subtask_ids":null}],"dayMemos":[{"id":"mig-memo-26d1de91658a79b6d6d267cc5b928d0ededa80b7e36c54e6199e1a2f4d094019","day":"2099-11-18","folder_id":null,"text":"날짜 메모"}],"reviews":[{"doc_id":"dry-a","line_index":6,"line_id":"dry-a-6","raw":"- [x] 별도로 끝낸 일","id":"mig-review-c0603e029d3d8941f80503ea3724e3e91940ae475d3a14d414c97f1118a69125","reason":"scope-mismatch"},{"doc_id":"dry-a","line_index":8,"line_id":"dry-a-8","raw":"- [ ] 날짜 없는 일","id":"mig-review-68f61412f9b041c841e52fe30369fd31e6b1e10a6d7aac599c205676470365ad","reason":"scope-mismatch"}],"repeats":[],"imports":[],"excludedProgress":[],"retainedRepeatDays":[],"folderMerges":[],"needsTables":["migration-ledger","review-items","day-memos"],"blockers":[],"counts":{"lines":18,"tasks":4,"subtasks":1,"done":2,"folders":2,"dayRecords":1,"dayMemos":1,"review":2}},"checks":{"lines":true,"tasks":true,"completion":true,"progress":true,"fields":true,"repeatsAndImports":true,"characters":true,"roundTrip":true,"deterministic":true},"rows":{"tasks":[{"id":"dry-a-3","parent_id":null,"folder_id":"fixture-folder","title":"부모 작업","memo":"두 칸  유지","status":"open","percent":35,"done_on":null,"do_unit":"day","do_date":"2099-11-18","do_time":null,"due_date":null,"wait_since":null,"sort_key":"000000","first_date":null,"postpone_count":0,"origin":{"legacy":{"doc_id":"dry-a","line_index":3}},"deleted_at":null,"groups":{},"delete_batch":null,"ext":{},"own_values":{},"moved_by_hand":false,"notify_off":false,"repeat_from":null},{"id":"dry-a-5","parent_id":"dry-a-3","folder_id":"fixture-folder","title":"딸린 작업","memo":null,"status":"done","percent":100,"done_on":null,"do_unit":"day","do_date":"2099-11-18","do_time":null,"due_date":null,"wait_since":null,"sort_key":"000001","first_date":null,"postpone_count":0,"origin":{"legacy":{"doc_id":"dry-a","line_index":5}},"deleted_at":null,"groups":{},"delete_batch":null,"ext":{},"own_values":{},"moved_by_hand":false,"notify_off":false,"repeat_from":null},{"id":"dry-a-6","parent_id":null,"folder_id":"target-folder","title":"별도로 끝낸 일","memo":null,"status":"done","percent":100,"done_on":null,"do_unit":"day","do_date":"2099-11-18","do_time":null,"due_date":null,"wait_since":null,"sort_key":"000000","first_date":null,"postpone_count":0,"origin":{"legacy":{"doc_id":"dry-a","line_index":6}},"deleted_at":null,"groups":{},"delete_batch":null,"ext":{},"own_values":{},"moved_by_hand":false,"notify_off":false,"repeat_from":null},{"id":"dry-a-8","parent_id":null,"folder_id":"target-folder","title":"날짜 없는 일","memo":null,"status":"open","percent":0,"done_on":null,"do_unit":"none","do_date":null,"do_time":null,"due_date":null,"wait_since":null,"sort_key":"000000","first_date":null,"postpone_count":0,"origin":{"legacy":{"doc_id":"dry-a","line_index":8}},"deleted_at":null,"groups":{},"delete_batch":null,"ext":{},"own_values":{},"moved_by_hand":false,"notify_off":false,"repeat_from":null}],"folders":[{"id":"fixture-folder","title":"시험 폴더","parent_id":null,"sort_key":"000000","color":null,"icon":null,"deleted_at":null,"groups":{},"delete_batch":null,"ext":{},"end_date":null,"pinned":false,"closed_on":null,"source":null},{"id":"target-folder","title":"다른 시험 폴더","parent_id":null,"sort_key":"000001","color":null,"icon":null,"deleted_at":null,"groups":{},"delete_batch":null,"ext":{},"end_date":null,"pinned":false,"closed_on":null,"source":null}],"dayRecords":[{"task_id":"dry-a-3","day":"2099-11-17","percent":35,"source":"migration","memo":null,"do_time":null,"done_subtask_ids":null,"deleted_at":null,"moved_to":null,"moved_unit":null,"late_days":null,"at_ms":null,"device_id":null,"ext":{}}],"repeats":[],"occurrences":[],"dayMemos":[{"deleted_at":null,"groups":{},"delete_batch":null,"ext":{},"id":"mig-memo-26d1de91658a79b6d6d267cc5b928d0ededa80b7e36c54e6199e1a2f4d094019","origin":null,"day":"2099-11-18","body":"날짜 메모","folder_id":null,"sort_key":"00000000"}]}}$fixture_json$::jsonb;
  actor uuid:=gen_random_uuid();session_key uuid:=gen_random_uuid();migration_key text:=gen_random_uuid()::text;
  ephemeral_key bytea:=extensions.gen_random_bytes(32);today_day date:=(now() at time zone 'Asia/Seoul')::date;
  original jsonb;src jsonb;payload jsonb;preview_input jsonb;commit_ack jsonb;reply jsonb;page jsonb;frozen jsonb;
  before_task jsonb;after_task jsonb;first_review text;second_review text;review_cmd jsonb;file_before jsonb;file_after jsonb;
begin
  -- A unique insert into an empty table owns the sandbox key. No existing signing value is read, replaced or logged.
  if exists(select 1 from flowme_private.alpha_command_signing_keys_v1) then raise exception 'Use a disposable fixture database with an empty signing table';end if;
  insert into flowme_private.alpha_command_signing_keys_v1(id,secret_key) values(true,ephemeral_key);
  insert into auth.users(id) values(actor);
  insert into auth.sessions(id,user_id) values(session_key,actor);
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','is_anonymous',false,'session_id',session_key,
    'exp',floor(extract(epoch from now()))::bigint+3600)::text,true);
  fixture:=replace(replace(fixture::text,'2099-11-17',(today_day-1)::text),'2099-11-18',today_day::text)::jsonb;
  original:=flowme_private.empty_account_v1(actor)||jsonb_build_object('revision',7,'space',fixture->'space');
  insert into public.flowme_alpha_accounts(owner_id,account) values(actor,original);
  src:=pg_temp.stage4_fixture_rpc('{"kind":"source"}',ephemeral_key);
  if src->'ok' is distinct from 'true'::jsonb or src#>'{value,account,space}' is distinct from fixture->'space' then raise exception 'public source mismatch';end if;
  preview_input:=jsonb_build_object('rules',1,'revision',7,'sourceToken',src#>'{value,sourceToken}','answers',fixture->'answers',
    'deviceLines',fixture->'deviceLines','plan',fixture->'plan');
  payload:=(fixture-array['space'])||jsonb_build_object('kind','commit','id',migration_key,'rulesVersion',1,'expectedRevision',7,
    'sourceToken',src#>'{value,sourceToken}','previewDigest',flowme_private.tu_migration_hash_v1(pg_temp.stage4_fixture_text(preview_input)));
  reply:=pg_temp.stage4_fixture_rpc(jsonb_set(payload,'{expectedRevision}','8'),ephemeral_key);
  if reply->>'reason' is distinct from 'source-changed' then raise exception 'stale source passed outer commit';end if;
  reply:=pg_temp.stage4_fixture_rpc(jsonb_set(payload,'{rows,tasks,0,status}','"invalid-status"'),ephemeral_key);
  if reply->>'reason' is distinct from 'migration-check' or exists(select 1 from flowme_private.tu_tasks_v1 t where t.owner_id=actor)
    then raise exception 'native row constraint or outer rollback failed';end if;
  commit_ack:=pg_temp.stage4_fixture_rpc(payload,ephemeral_key);
  if commit_ack#>>'{value,state}' is distinct from 'moved' or commit_ack#>'{value,counts}' is distinct from fixture#>'{plan,counts}'
    or commit_ack is distinct from pg_temp.stage4_fixture_rpc(payload,ephemeral_key) then raise exception 'commit receipt or replay mismatch';end if;
  page:=pg_temp.stage4_fixture_rpc('{"kind":"pull"}',ephemeral_key);
  if page->'ok' is distinct from 'true'::jsonb or jsonb_array_length(page#>'{value,rows,tasks}')<>4
    or not exists(select 1 from jsonb_array_elements(page#>'{value,rows,tasks}') t(r) where t.r->>'id'='dry-a-3' and t.r->>'do_date'=today_day::text
      and t.r->>'folder_id'='fixture-folder' and t.r->>'memo'='두 칸  유지')
    or not exists(select 1 from jsonb_array_elements(page#>'{value,rows,tasks}') t(r) where t.r->>'id'='dry-a-5' and t.r->>'parent_id'='dry-a-3' and t.r->>'status'='done')
    or not exists(select 1 from jsonb_array_elements(page#>'{value,rows,tasks}') t(r) where t.r->>'id'='dry-a-8' and t.r->>'do_date' is null)
    or jsonb_array_length(page#>'{value,rows,dayRecords}')<>1 or jsonb_array_length(page#>'{value,rows,dayMemos}')<>1 then raise exception 'today, child, undated item or materialized record mismatch';end if;
  select t.r into strict before_task from jsonb_array_elements(page#>'{value,rows,tasks}') t(r) where t.r->>'id'='dry-a-3';
  frozen:=pg_temp.stage4_fixture_rpc('{"kind":"archive"}',ephemeral_key);
  if jsonb_array_length(frozen#>'{value,documents}')<>2 or jsonb_array_length(frozen#>'{value,ledger}')<>18 then raise exception 'original or ledger missing';end if;
  select r.entry->>'id' into strict first_review from jsonb_array_elements(frozen#>'{value,reviews}') r(entry) where r.entry->>'raw'='기기에서만 써 둔 날짜 글';
  select r.entry->>'id' into strict second_review from jsonb_array_elements(frozen#>'{value,reviews}') r(entry) where r.entry->>'raw'='기기에서만 써 둔 폴더 글';
  file_before:=pg_temp.stage4_fixture_rpc('{"kind":"changes"}',ephemeral_key);
  review_cmd:=jsonb_build_object('kind','review','id',migration_key,'reviewId',first_review,'decision',jsonb_build_object('kind','keep'));
  reply:=pg_temp.stage4_fixture_rpc(review_cmd||'{"decision":{"kind":"memo"}}'::jsonb,ephemeral_key);
  if reply is distinct from '{"ok":false,"reason":"invalid"}'::jsonb
    or file_before is distinct from pg_temp.stage4_fixture_rpc('{"kind":"changes"}',ephemeral_key) then raise exception 'device memo changed a task or the review';end if;
  reply:=pg_temp.stage4_fixture_rpc(review_cmd,ephemeral_key);
  if reply->'ok' is distinct from 'true'::jsonb or reply is distinct from pg_temp.stage4_fixture_rpc(review_cmd,ephemeral_key) then raise exception 'keep replay failed';end if;
  review_cmd:=review_cmd||jsonb_build_object('decision',jsonb_build_object('kind','day','day',today_day+1));
  reply:=pg_temp.stage4_fixture_rpc(review_cmd,ephemeral_key);
  if reply->'ok' is distinct from 'true'::jsonb or reply is distinct from pg_temp.stage4_fixture_rpc(review_cmd,ephemeral_key) then raise exception 'new day decision or replay failed';end if;
  review_cmd:=review_cmd||jsonb_build_object('reviewId',second_review,'decision',jsonb_build_object('kind','folder','folderId','target-folder'));
  reply:=pg_temp.stage4_fixture_rpc(review_cmd,ephemeral_key);
  if reply->'ok' is distinct from 'true'::jsonb then raise exception 'folder decision failed';end if;
  page:=pg_temp.stage4_fixture_rpc('{"kind":"pull"}',ephemeral_key);
  select r.entry into strict after_task from jsonb_array_elements(page#>'{value,rows,tasks}') r(entry) where r.entry->>'id'='dry-a-3';
  if after_task is distinct from before_task or
    (select count(*) from jsonb_array_elements(page#>'{value,rows,dayMemos}') r(entry) where r.entry->>'body'='기기에서만 써 둔 날짜 글' and r.entry->>'day'=(today_day+1)::text)<>1 or
    (select count(*) from jsonb_array_elements(page#>'{value,rows,dayMemos}') r(entry) where r.entry->>'body'='기기에서만 써 둔 폴더 글' and r.entry->>'folder_id'='target-folder')<>1 then raise exception 'device source or independent task was changed';end if;
  -- Signed migration reviews, unlike device copies, may place the exact ledger-owned task.
  select r.entry->>'id' into strict first_review from jsonb_array_elements(frozen#>'{value,reviews}') r(entry)
    where r.entry->>'source'='migration' and r.entry->>'line_id'='dry-a-6';
  select r.entry->>'id' into strict second_review from jsonb_array_elements(frozen#>'{value,reviews}') r(entry)
    where r.entry->>'source'='migration' and r.entry->>'line_id'='dry-a-8';
  reply:=pg_temp.stage4_fixture_rpc(review_cmd||jsonb_build_object('reviewId',first_review,'decision',jsonb_build_object('kind','day','day',today_day+2)),ephemeral_key);
  if reply->'ok' is distinct from 'true'::jsonb then raise exception 'migration day failed';end if;
  reply:=pg_temp.stage4_fixture_rpc(review_cmd||jsonb_build_object('reviewId',second_review,'decision',jsonb_build_object('kind','folder','folderId','fixture-folder')),ephemeral_key);
  if reply->'ok' is distinct from 'true'::jsonb or not exists(select 1 from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id='dry-a-6' and t.do_date=today_day+2)
    or not exists(select 1 from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id='dry-a-8' and t.folder_id='fixture-folder')
    then raise exception 'legitimate ledger destinations were lost';end if;
  reply:=pg_temp.stage4_fixture_rpc(jsonb_build_object('kind','return','id',migration_key,'expectedCursor',file_before#>'{value,cursor}','exportDigest',file_before#>'{value,digest}'),ephemeral_key);
  if reply->>'reason' is distinct from 'export-changed' then raise exception 'stale export accepted';end if;
  file_after:=pg_temp.stage4_fixture_rpc('{"kind":"changes"}',ephemeral_key);
  reply:=pg_temp.stage4_fixture_rpc(jsonb_build_object('kind','return','id',migration_key,'expectedCursor',file_after#>'{value,cursor}','exportDigest',file_after#>'{value,digest}'),ephemeral_key);
  if reply#>>'{value,state}' is distinct from 'returned' or original is distinct from (select a.account from public.flowme_alpha_accounts a where a.owner_id=actor)
    then raise exception 'return did not preserve the original';end if;
end;
$full$;
rollback;
