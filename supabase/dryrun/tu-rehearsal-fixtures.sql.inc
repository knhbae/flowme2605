-- Fixture helpers for the combined rehearsal. The caller creates the temp tables and limits the whole file to one transaction.
create function pg_temp.check_legacy_guard(actor uuid) returns void language plpgsql security invoker set search_path=''
as $guard_case$
begin
  if not exists(select 1 from pg_temp.tu_fixture_owners f where f.id=actor) then raise exception 'fixture owner required';end if;
  begin
    update public.flowme_alpha_accounts a set account=jsonb_set(a.account,'{revision}',to_jsonb((a.account->>'revision')::int+1))
      where a.owner_id=actor;
    raise exception 'guard did not block synthetic moved owner';
  exception when sqlstate 'TU004' then
    if sqlerrm<>'legacy-write-blocked' then raise;end if;
  end;
end;
$guard_case$;

create function pg_temp.check_backup_restore(actor uuid) returns void language plpgsql security invoker set search_path=''
as $roundtrip$
declare before_doc jsonb; emptied jsonb; after_doc jsonb;
begin
  if auth.uid() is distinct from actor or not exists(select 1 from pg_temp.tu_fixture_owners f where f.id=actor) then
    raise exception 'fixture owner required';
  end if;
  set local role authenticated;
  before_doc:=public.flowme_tu_backup_v1();
  reset role;
  if before_doc->>'ok' is distinct from 'true' or before_doc->>'subject' is distinct from actor::text or
    before_doc#>>'{value,counts,tu_accounts_v1}' is distinct from '1' then raise exception 'backup fixture unavailable';end if;
  delete from flowme_private.tu_accounts_v1 a where a.owner_id=actor;
  if not found then raise exception 'fixture account did not exist';end if;
  emptied:=flowme_private.tu_backup_document_v1();
  if exists(select 1 from jsonb_each_text(emptied->'counts') c where c.value<>'0') then raise exception 'fixture deletion incomplete';end if;
  perform pg_temp.restore_tu_backup(actor,before_doc->'value');
  set local role authenticated;
  after_doc:=public.flowme_tu_backup_v1();
  reset role;
  if after_doc->>'subject' is distinct from actor::text or after_doc->>'ok' is distinct from 'true' or
    after_doc#>'{value,tables}' is distinct from before_doc#>'{value,tables}' or
    after_doc#>'{value,counts}' is distinct from before_doc#>'{value,counts}' then raise exception 'restore content mismatch';end if;
end;
$roundtrip$;

-- Only used if the installing role cannot isolate the two original singleton relations.
-- Read RPCs still use authenticated. Only the signing boundary is skipped for writes.
create function pg_temp.unsigned_migration_write(input jsonb,raw_text text) returns jsonb language plpgsql security invoker set search_path=''
as $internal$
declare actor uuid:=auth.uid(); original jsonb; result jsonb;
begin
  if actor is null or not exists(select 1 from pg_temp.tu_fixture_owners f where f.id=actor) or
     flowme_private.live_session_v1() is not true then raise exception 'fixture owner required';end if;
  if input->>'kind'='commit' then
    select a.account into strict original from public.flowme_alpha_accounts a where a.owner_id=actor for update;
    result:=flowme_private.tu_migration_install_v1(input,original,flowme_private.tu_migration_hash_v1(raw_text),'[]'::jsonb);
  elsif input->>'kind' in ('review','device','return') then
    result:=flowme_private.tu_migration_act_v1(input);
  else raise exception 'unknown unsigned fixture operation';
  end if;
  return jsonb_build_object('ok',true,'value',result);
exception when sqlstate 'TU004' then return jsonb_build_object('ok',false,'reason',sqlerrm);
  when data_exception or integrity_constraint_violation then
    return jsonb_build_object('ok',false,'reason',case when input->>'kind'='commit' then 'migration-check' else 'review-changed' end);
end;
$internal$;

create function pg_temp.check_unsigned_editions(actor uuid) returns void language plpgsql security invoker set search_path=''
as $edition$
declare f text:='flow-'||gen_random_uuid();first_id text:='fver-'||gen_random_uuid();second_id text:='fver-'||gen_random_uuid();
begin
  if auth.uid() is distinct from actor or not exists(select 1 from pg_temp.tu_fixture_owners r where r.id=actor) then raise exception 'fixture owner required';end if;
  insert into flowme_private.tu_flows_v1(owner_id,id,source_folder_id,seq,created_at,updated_at) values(actor,f,'fixture',1,now(),now());
  insert into flowme_private.tu_flow_versions_v1(owner_id,flow_id,id,number,status,title,summary,anchor,steps,source,author_label,ext,seq,created_at,published_at)
    select actor,f,v.id,v.n,'published','fixture','','"first"','[]','{"kind":"mine","label":"","url":""}','','{}',v.n+1,now(),now()
    from (values(first_id,1),(second_id,2)) v(id,n);
  update flowme_private.tu_flows_v1 h set current_version_id=first_id,seq=4 where h.owner_id=actor and h.id=f;
  if public.flowme_tu_flow_public_v1(f,first_id)->>'versionId' is distinct from first_id then raise exception 'first edition unavailable';end if;
  update flowme_private.tu_flows_v1 h set current_version_id=second_id,seq=5 where h.owner_id=actor and h.id=f;
  update flowme_private.tu_accounts_v1 a set seq=5 where a.owner_id=actor;
  if public.flowme_tu_flow_public_v1(f,first_id) is not null or
    public.flowme_tu_flow_public_v1(f,null)->>'versionId' is distinct from second_id then raise exception 'stale edition visible';end if;
  perform pg_temp.check_backup_restore(actor);
end;
$edition$;
