-- Synthetic owner and source only. Run as a single transaction after both stage 4 migrations.
-- The locked live-session/public write boundary is a separate deployment check; this script calls private workers.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
create temp table tu_dry_source(owner_id uuid primary key,account jsonb not null);
create trigger dry_legacy_guard before update of account on tu_dry_source for each row execute function flowme_private.tu_legacy_guard_v1();

do $fixture$
declare actor uuid:=gen_random_uuid(); original jsonb:='{"revision":7,"space":{"text":{"version":11,"documents":[{"id":"doc","title":"fixture","lines":[{"id":"l","text":"dry original"}]}],"flows":[]}}}';
  migration_key text:=gen_random_uuid()::text; next_key text:=gen_random_uuid()::text;
  request_body jsonb; plan_value jsonb; checks jsonb; native_rows jsonb; device_item jsonb; reply jsonb; initial jsonb; stale_export jsonb; latest_export jsonb; fence jsonb; decision jsonb;
  counts jsonb:='{"lines":1,"tasks":0,"subtasks":0,"done":0,"folders":0,"dayRecords":0,"dayMemos":0,"review":1}';
  probe jsonb:='{"title":"x","rule":{"freq":"monthly","month_day":31,"interval":1},"start_date":"2027-01-31","ends":{"kind":"none"}}';
begin
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
  if auth.uid() is distinct from actor then raise exception 'synthetic owner mismatch';end if;
  if flowme_private.tu_migration_public_refs_v1('{"flows":[],"versions":[]}','dry-owner')<>'[]'::jsonb
    or flowme_private.tu_migration_public_refs_v1('{"flows":[{"id":"f","ownerId":"dry-owner","currentVersionId":"v"},{"id":"g","ownerId":"other","currentVersionId":"z"}],
      "versions":[{"id":"v","flowId":"f","title":"private fixture title"},{"id":"z","flowId":"g"}]}','dry-owner')
      is distinct from '[{"flowId":"f","versionId":"v"}]'::jsonb then raise exception 'published ID-only projection failed';end if;
  insert into pg_temp.tu_dry_source(owner_id,account) values(actor,original);
  plan_value:=jsonb_build_object('blockers','[]'::jsonb,'counts',counts,'retainedRepeatDays','[]'::jsonb,'imports','[]'::jsonb,'repeats','[]'::jsonb,
    'ledger','[{"doc_id":"doc","line_index":0,"line_id":"l","raw":"dry original","kind":"legacy-only","dest":"review","dest_id":"review-one"}]'::jsonb,
    'reviews','[{"id":"review-one","doc_id":"doc","line_index":0,"line_id":"l","raw":"dry original","reason":"no-place-text"}]'::jsonb);
  checks:='{"lines":true,"tasks":true,"completion":true,"progress":true,"fields":true,"repeatsAndImports":true,"characters":true,"roundTrip":true,"deterministic":true}';
  native_rows:='{"folders":[],"tasks":[],"dayRecords":[],"dayMemos":[],"repeats":[],"occurrences":[]}';
  request_body:=jsonb_build_object('kind','commit','rulesVersion',1,'id',migration_key,'expectedRevision',7,'sourceToken',flowme_private.tu_migration_hash_v1(original::text),
    'previewDigest',repeat('a',64),'checks',checks,'rows',native_rows,'plan',plan_value,'answers','{}'::jsonb,'deviceLines','[]'::jsonb);
  begin
    perform flowme_private.tu_migration_install_v1(jsonb_set(request_body,'{plan,ledger,0,raw}','"wrong"'),original,'bad');
    raise exception 'mismatched ledger was accepted';
  exception when sqlstate 'TU004' then if sqlerrm<>'migration-check' then raise;end if;end;
  if exists(select 1 from flowme_private.tu_accounts_v1 a where a.owner_id=actor) then raise exception 'failed install left partial data';end if;
  begin
    perform flowme_private.tu_migration_install_v1(request_body,original||'{"revision":8}'::jsonb,'bad');
    raise exception 'changed source was accepted';
  exception when sqlstate 'TU004' then if sqlerrm<>'source-changed' then raise;end if;end;
  initial:=flowme_private.tu_migration_install_v1(request_body,original,'hash1');
  reply:=flowme_private.tu_migration_install_v1(request_body,original,'hash1');
  if reply<>initial or reply->>'state'<>'moved' or reply->>'openReviews'<>'1' then raise exception 'commit replay changed durable state';end if;
  begin
    update pg_temp.tu_dry_source set account=original||'{"revision":8}'::jsonb where owner_id=actor;
    raise exception 'old-form update succeeded';
  exception when sqlstate 'TU004' then if sqlerrm<>'legacy-write-blocked' then raise;end if;end;
  stale_export:=flowme_private.tu_migration_changes_v1(migration_key);
  device_item:=jsonb_build_object('kind','device','id',migration_key,'lines','[{"doc_id":"doc","line_index":2,"raw":"dry device copy"}]'::jsonb);
  reply:=flowme_private.tu_migration_act_v1(device_item);
  if reply->>'openReviews'<>'2' or reply<>flowme_private.tu_migration_act_v1(device_item) then raise exception 'device replay changed cursor or lost the source';end if;
  decision:=jsonb_build_object('kind','review','id',migration_key,'reviewId','review-one','decision','{"kind":"memo"}'::jsonb);
  reply:=flowme_private.tu_migration_act_v1(decision);
  if reply->>'openReviews'<>'1' or reply<>flowme_private.tu_migration_act_v1(decision)
    or not exists(select 1 from flowme_private.tu_day_memos_v1 m where m.owner_id=actor and m.body='dry original') then raise exception 'review memo was lost or duplicated';end if;
  fence:=jsonb_build_object('kind','return','id',migration_key,'expectedCursor',stale_export->'cursor','exportDigest',stale_export->'digest');
  begin
    perform flowme_private.tu_migration_act_v1(fence);raise exception 'old export was accepted';
  exception when sqlstate 'TU004' then if sqlerrm<>'export-changed' then raise;end if;end;
  latest_export:=flowme_private.tu_migration_changes_v1(migration_key);
  if strpos(latest_export->>'text','dry device copy')=0 then raise exception 'late device text omitted';end if;
  fence:=fence||jsonb_build_object('expectedCursor',latest_export->'cursor','exportDigest',latest_export->'digest');
  reply:=flowme_private.tu_migration_act_v1(fence);
  if reply->>'state'<>'returned' or reply<>flowme_private.tu_migration_act_v1(fence) then raise exception 'return replay failed';end if;
  update pg_temp.tu_dry_source set account=original||'{"revision":8}'::jsonb where owner_id=actor;
  select s.account into strict original from pg_temp.tu_dry_source s where s.owner_id=actor;
  request_body:=request_body||jsonb_build_object('id',next_key,'expectedRevision',8,'sourceToken',flowme_private.tu_migration_hash_v1(original::text));
  reply:=flowme_private.tu_migration_install_v1(request_body,original,'hash2');
  if (reply->>'epoch')::int<=(initial->>'epoch')::int or (reply->>'cursor')::bigint<=(latest_export->>'cursor')::bigint
    or not exists(select 1 from flowme_private.tu_migrations_v1 m where m.owner_id=actor and m.id=migration_key and m.status='replaced'
      and m.snapshot#>>'{account,revision}'='7' and m.snapshot->'publishedFlows'='[]'::jsonb and m.discarded#>>'{rows,dayMemos,0,body}'='dry original') then raise exception 'second migration overwrote previous snapshot';end if;
  if flowme_private.tu_repeat_valid_stage3(probe) is not true or flowme_private.tu_matches_stage3(probe,date '2027-03-28') is not true
    or flowme_private.tu_matches_stage3(probe,date '2027-03-31') is not false or flowme_private.tu_matches_stage3(probe #- '{rule,interval}',date '2027-03-31') is not true
    or flowme_private.tu_repeat_valid_stage3(jsonb_set(probe,'{rule,interval}','25')) is not false then raise exception 'legacy month clamp or range diverged';end if;
end;
$fixture$;
rollback;
