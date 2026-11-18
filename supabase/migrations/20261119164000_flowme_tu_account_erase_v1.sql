-- Stage 7. Installing this file grants no account deletion or anonymous receipt access.
begin;
set local lock_timeout='2s';
create table flowme_private.tu_erasure_receipts_v1(
 receipt_digest text primary key check(receipt_digest ~ '^[0-9a-f]{64}$'),completed_at timestamptz not null
);
alter table flowme_private.tu_erasure_receipts_v1 enable row level security;
alter table flowme_private.tu_erasure_receipts_v1 force row level security;
revoke all on table flowme_private.tu_erasure_receipts_v1 from public,anon,authenticated,service_role;

-- Replaced only by the separately approved account-erasure permission script.
create function flowme_private.tu_account_erasure_approved_v1() returns boolean language sql stable security invoker set search_path=''
as $closed$ select false;$closed$;
create function flowme_private.tu_account_auth_final_v1() returns void language plpgsql volatile security invoker set search_path=''
as $closed$ begin raise insufficient_privilege;end;$closed$;

create function flowme_private.tu_account_signature_v1(subject text,mode text,raw_text text,signature text)
returns boolean language sql stable security invoker set search_path='' set row_security=off
as $sig$
 select coalesce((select encode(extensions.hmac(convert_to(subject||E'\nflowme-tu-account-'||mode||E'/1\n'||raw_text,'UTF8'),k.secret_key,'sha256'),'hex')=signature
  from flowme_private.alpha_command_signing_keys_v1 k where k.id and mode in ('delete','status')),false);
$sig$;

-- Only independently owned editions with no surviving reference may be removed from the old shared repository.
create function flowme_private.tu_account_legacy_plan_v1() returns jsonb language plpgsql stable security invoker set search_path='' set row_security=off
as $old$
declare actor uuid:=auth.uid();owner_alias text;current_repo jsonb;projected jsonb;refs jsonb;flow_ids text[];ref_ids text[];ref text;heads jsonb;
begin
 select i.public_actor_id into owner_alias from flowme_private.alpha_social_identities_v1 i where i.owner_id=actor;
 select s.repository into current_repo from flowme_private.alpha_social_state_v1 s where s.id;
 if current_repo is null or flowme_private.alpha_social_repository_shape_v1(current_repo) is not true then return null;end if;
 select coalesce(array_agg(f.r->>'id' order by f.r->>'id'),'{}'),coalesce(jsonb_agg(f.r order by f.r->>'id'),'[]') into flow_ids,heads from jsonb_array_elements(current_repo->'flows') f(r) where f.r->>'ownerId'=owner_alias;
 if exists(select 1 from jsonb_array_elements(current_repo->'versions') v(r) where v.r->>'flowId'=any(flow_ids) and v.r->>'createdBy' is distinct from owner_alias)
  or exists(select 1 from jsonb_array_elements(current_repo->'flows') f(r) where f.r->>'id'=any(flow_ids) and not exists(
   select 1 from jsonb_array_elements(current_repo->'versions') v(r) where v.r->>'flowId'=f.r->>'id' and v.r->>'id'=f.r->>'currentVersionId')) then return null;end if;
 select coalesce(array_agg(v.r->>'id'),'{}')||flow_ids into ref_ids from jsonb_array_elements(current_repo->'versions') v(r) where v.r->>'flowId'=any(flow_ids);
 select jsonb_build_array(coalesce(jsonb_agg(v.r order by v.n) filter(where v.r->>'flowId'=any(flow_ids)),'[]')) into refs
 from jsonb_array_elements(current_repo->'versions') with ordinality v(r,n);
 projected:=jsonb_set(current_repo,'{flows}',(select coalesce(jsonb_agg(f.r order by f.n),'[]') from jsonb_array_elements(current_repo->'flows') with ordinality f(r,n)
   where not (f.r->>'id'=any(flow_ids))));
 projected:=jsonb_set(projected,'{versions}',(select coalesce(jsonb_agg(v.r order by v.n),'[]') from jsonb_array_elements(current_repo->'versions') with ordinality v(r,n)
   where not (v.r->>'flowId'=any(flow_ids))));
 if flowme_private.alpha_social_repository_shape_v1(projected) is not true or strpos(projected::text,actor::text)>0
  or (owner_alias is not null and strpos(projected::text,owner_alias)>0) then return null;end if;
 foreach ref in array ref_ids loop
  if strpos(projected::text,ref)>0 or exists(select 1 from public.flowme_alpha_accounts a where a.owner_id<>actor and strpos(a.account::text,ref)>0)
   or exists(select 1 from flowme_private.alpha_operations_v1 o where o.owner_id<>actor and strpos((to_jsonb(o)-'owner_id')::text,ref)>0)
   or exists(select 1 from flowme_private.alpha_preservation_archives_v1 a where a.owner_id<>actor and (strpos(a.source_raw,ref)>0 or strpos(a.receipt::text,ref)>0))
   or exists(select 1 from flowme_private.tu_migrations_v1 m where m.owner_id<>actor and (strpos(m.snapshot::text,ref)>0 or strpos(m.discarded::text,ref)>0))
   or exists(select 1 from flowme_private.tu_flow_imports_v1 i where i.owner_id<>actor and strpos(i.flow_ref::text,ref)>0)
  then return null;end if;
 end loop;
 return jsonb_build_object('repository',projected,'count',cardinality(flow_ids),'fence',encode(extensions.digest(convert_to(jsonb_build_array(owner_alias,heads,refs)::text,'UTF8'),'sha256'),'hex'));
exception when undefined_table or undefined_column or insufficient_privilege then return null;
end;$old$;
revoke all on function flowme_private.tu_account_legacy_plan_v1() from public,anon,authenticated,service_role;

create function flowme_private.tu_account_scope_v1() returns jsonb language plpgsql stable security invoker set search_path='' set row_security=off
as $scope$
declare actor uuid:=auth.uid();sid uuid:=(auth.jwt()->>'session_id')::uuid;session_at timestamptz;head flowme_private.tu_accounts_v1%rowtype;
 old_account jsonb;legacy_version bigint;old_plan jsonb;
begin
 if actor is null or flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
 select s.created_at into session_at from auth.sessions s where s.id=sid and s.user_id=actor;
 if session_at is null or session_at>clock_timestamp() or session_at<clock_timestamp()-interval '10 minutes' then return '{"ok":false,"reason":"reauth-required"}';end if;
 old_plan:=flowme_private.tu_account_legacy_plan_v1();if old_plan is null then return '{"ok":false,"reason":"data-hold"}';end if;
 select a.* into head from flowme_private.tu_accounts_v1 a where a.owner_id=actor;
 select l.account into old_account from public.flowme_alpha_accounts l where l.owner_id=actor;
 legacy_version:=case when old_account is null then -1 else (old_account->>'revision')::bigint end;
 if legacy_version is null or old_account is not null and jsonb_typeof(old_account#>'{space,text,documents}') is distinct from 'array' then return '{"ok":false,"reason":"data-hold"}';end if;
 return jsonb_build_object('ok',true,'value',jsonb_build_object('owner',actor,'session',sid,'epoch',coalesce(head.epoch,0),'cursor',coalesce(head.seq,0),'legacyRevision',legacy_version,'sourceFence',old_plan->>'fence',
   'counts',jsonb_build_object('tasks',(select count(*) from flowme_private.tu_tasks_v1 t where t.owner_id=actor),
    'folders',(select count(*) from flowme_private.tu_folders_v1 f where f.owner_id=actor),'repeats',(select count(*) from flowme_private.tu_repeats_v1 r where r.owner_id=actor),
    'dayMemos',(select count(*) from flowme_private.tu_day_memos_v1 m where m.owner_id=actor),'publishedFlows',(old_plan->>'count')::integer+(select count(*) from flowme_private.tu_flows_v1 h where h.owner_id=actor and h.current_version_id is not null and not h.archived),
    'legacyDocuments',coalesce(jsonb_array_length(old_account#>'{space,text,documents}'),0))));
exception when undefined_table or undefined_column or insufficient_privilege then return '{"ok":false,"reason":"data-hold"}';
end;$scope$;

-- The Storage API owns object bytes. Unreviewed snapshots, shared content and unknown owner relations need independent disposition.
create function flowme_private.tu_account_clear_v1() returns boolean language plpgsql stable security invoker set search_path='' set row_security=off
as $clear$
declare actor uuid:=auth.uid();
begin
 if actor is null then return false;end if;
 if to_regclass('auth.refresh_tokens') is null or to_regclass('auth.identities') is null then return false;end if;
 if exists(select 1 from auth.refresh_tokens r where r.user_id::text=actor::text and not exists(
   select 1 from auth.sessions sess where sess.id=r.session_id and sess.user_id=actor)) then return false;end if;
 if exists(select 1 from pg_catalog.pg_namespace n where left(n.nspname,16)='flowme_snapshot_') then return false;end if;
 if exists(select 1 from pg_catalog.pg_constraint k join pg_catalog.pg_class t on t.oid=k.conrelid join pg_catalog.pg_namespace n on n.oid=t.relnamespace
   where k.contype='f' and k.confrelid='auth.users'::regclass and not (
      n.nspname='auth' and t.relname in ('identities','sessions','mfa_factors','one_time_tokens','webauthn_credentials','oauth_authorizations','oauth_consents') and k.confdeltype='c'
     or n.nspname='storage' and t.relname='objects' or n.nspname='public' and t.relname='flowme_alpha_accounts'
     or n.nspname='flowme_private' and t.relname in ('alpha_social_identities_v1','alpha_social_rate_v1','alpha_preservation_archives_v1','alpha_social_media_v1') or n.nspname='flowme_private' and t.relname='tu_accounts_v1' and k.conname='tu_accounts_auth_owner_stage7' and k.confdeltype='a'))
 then return false;end if;
 if exists(select 1 from pg_catalog.pg_class t join pg_catalog.pg_namespace n on n.oid=t.relnamespace
  where t.relkind in ('r','p','m') and n.nspname in ('public','flowme_private')
   and exists(select 1 from pg_catalog.pg_attribute a where a.attrelid=t.oid and not a.attisdropped and a.attnum>0 and a.attname in ('owner_id','user_id','actor_id'))
   and not ((n.nspname='public' and t.relname='flowme_alpha_accounts') or (n.nspname='flowme_private' and t.relname in
    ('alpha_operations_v1','alpha_social_identities_v1','alpha_social_media_v1','alpha_preservation_archives_v1','alpha_social_rate_v1','alpha_official_identities_v1',
     'tu_accounts_v1','tu_folders_v1','tu_tasks_v1','tu_day_records_v1','tu_ops_v1','tu_conflicts_v1','tu_repeats_v1','tu_occurrences_v1','tu_day_memos_v1',
     'tu_migrations_v1','tu_migration_ledger_v1','tu_review_items_v1','tu_flow_imports_v1','tu_flows_v1','tu_flow_versions_v1')))) then return false;end if;
 -- Unknown children without owner_id can also cascade across the application boundary.
 if exists(select 1 from pg_catalog.pg_constraint k join pg_catalog.pg_class target on target.oid=k.confrelid join pg_catalog.pg_namespace tn on tn.oid=target.relnamespace
   join pg_catalog.pg_class child on child.oid=k.conrelid join pg_catalog.pg_namespace cn on cn.oid=child.relnamespace
   where k.contype='f' and ((tn.nspname='public' and target.relname='flowme_alpha_accounts')
     or (tn.nspname='flowme_private' and (target.relname like 'tu\_%' escape '\' or target.relname in ('alpha_social_identities_v1','alpha_operations_v1','alpha_social_rate_v1','alpha_preservation_archives_v1'))))
     and not (cn.nspname='flowme_private' and child.relname in ('alpha_operations_v1','alpha_official_identities_v1','tu_folders_v1','tu_tasks_v1','tu_day_records_v1','tu_ops_v1',
      'tu_conflicts_v1','tu_repeats_v1','tu_occurrences_v1','tu_day_memos_v1','tu_migrations_v1','tu_migration_ledger_v1','tu_review_items_v1','tu_flow_imports_v1','tu_flows_v1','tu_flow_versions_v1'))) then return false;end if;
 if exists(select 1 from storage.objects o where o.owner_id=actor::text or to_jsonb(o)->>'owner'=actor::text or split_part(o.name,'/',1)=actor::text)
   or exists(select 1 from flowme_private.alpha_social_media_v1 m where m.owner_id=actor) then return false;end if;
 return true;
exception when undefined_table or undefined_column or insufficient_privilege then return false;
end;$clear$;

create function flowme_private.tu_account_prepare_v1() returns jsonb language plpgsql stable security definer set search_path='' set row_security=off
as $prepare$ declare scope jsonb;begin
 if not flowme_private.tu_account_erasure_approved_v1() then return '{"ok":false,"reason":"approval-required"}';end if;
 scope:=flowme_private.tu_account_scope_v1();if scope->>'ok'<>'true' then return scope;end if;
 if flowme_private.tu_account_clear_v1() is not true then return '{"ok":false,"reason":"data-hold"}';end if;return scope;
end;$prepare$;
create function flowme_private.tu_account_redact_v1(archived jsonb,flow_ids text[]) returns jsonb language plpgsql immutable security invoker set search_path=''
as $redact$
declare old_imports jsonb:=archived#>'{rows,imports}';new_imports jsonb;folder_ids text[];old_folders jsonb:=archived#>'{rows,folders}';new_folders jsonb;
 marker constant jsonb:='{"kind":"author-deleted","label":"작성자가 지운 Flow"}';
begin
 if jsonb_typeof(old_imports) is distinct from 'array' then return archived;end if;
 select array_agg(j.r->>'folder_id') into folder_ids from jsonb_array_elements(old_imports) j(r) where j.r#>>'{flow_ref,flow,flowId}'=any(flow_ids);
 if folder_ids is null then return archived;end if;
 select jsonb_agg(case when j.r#>>'{flow_ref,flow,flowId}'=any(flow_ids) then j.r||jsonb_build_object('flow_ref',marker,'items','[]'::jsonb,'paused_at',null,'push_choice',null)
   else j.r end order by j.n) into new_imports from jsonb_array_elements(old_imports) with ordinality j(r,n);
 archived:=jsonb_set(archived,'{rows,imports}',new_imports);
 if jsonb_typeof(old_folders)='array' then
  select coalesce(jsonb_agg(case when j.r->>'id'=any(folder_ids) then j.r||jsonb_build_object('source',marker,'ext',coalesce(j.r->'ext','{}')||'{"flow_paused_at":null}'::jsonb)
   else j.r end order by j.n),'[]'::jsonb) into new_folders from jsonb_array_elements(old_folders) with ordinality j(r,n);
  archived:=jsonb_set(archived,'{rows,folders}',new_folders);
 end if;return archived;
end;$redact$;

create function flowme_private.tu_account_delete_v1(input_text text,signature text) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=off set lock_timeout='3s'
as $erase$
declare actor uuid:=auth.uid();c jsonb;scope jsonb;s jsonb;now_ms bigint;receipt text;flow_ids text[];peer uuid;hi bigint;link record;
 marker constant jsonb:='{"kind":"author-deleted","label":"작성자가 지운 Flow"}';
begin
 if not flowme_private.tu_account_erasure_approved_v1() then return '{"ok":false,"reason":"approval-required"}';end if;
 if actor is null or flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
 if input_text is null or octet_length(input_text)>4096 or not flowme_private.tu_account_signature_v1(actor::text,'delete',input_text,signature)
 then return '{"ok":false,"reason":"invalid"}';end if;
 c:=input_text::jsonb;receipt:=c->>'receipt';
 if not flowme_private.tu_keys_internal_v1(c,array['receipt','session','epoch','cursor','legacyRevision','sourceFence','issued','confirmation','exportChoice'],'{}')
  or receipt !~ '^[0-9a-f]{64}$' or c->>'confirmation' is distinct from '지우기' or coalesce(c->>'exportChoice','') not in ('skip','downloaded')
  then return '{"ok":false,"reason":"invalid"}';end if;
 -- Freeze the participating TU/native, legacy and object writers for one bounded transaction, then re-read all fences.
 lock table flowme_private.tu_accounts_v1 in exclusive mode;
 lock table public.flowme_alpha_accounts,flowme_private.alpha_social_state_v1,flowme_private.alpha_social_media_v1,flowme_private.alpha_operations_v1,flowme_private.alpha_preservation_archives_v1,storage.objects in share row exclusive mode;
 perform 1 from auth.users u where u.id=actor for update;
 if not found then return '{"ok":false,"reason":"unauthenticated"}';end if;
 perform 1 from auth.sessions sess where sess.user_id=actor and sess.id=(c->>'session')::uuid for share;
 scope:=flowme_private.tu_account_scope_v1();if scope->>'ok'<>'true' then return scope;end if;s:=scope->'value';
 if s->>'session' is distinct from c->>'session' then return '{"ok":false,"reason":"reauth-required"}';end if;
 now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 if ((c->>'issued')::bigint between now_ms-300000 and now_ms) is not true then return '{"ok":false,"reason":"expired"}';end if;
 if s->'epoch' is distinct from c->'epoch' or s->'cursor' is distinct from c->'cursor' or s->'legacyRevision' is distinct from c->'legacyRevision' or s->'sourceFence' is distinct from c->'sourceFence'
 then return '{"ok":false,"reason":"changed"}';end if;
 if flowme_private.tu_account_clear_v1() is not true then return '{"ok":false,"reason":"data-hold"}';end if;
 select array_agg(h.id) into flow_ids from flowme_private.tu_flows_v1 h where h.owner_id=actor;
 for peer in select distinct i.owner_id from flowme_private.tu_flow_imports_v1 i where i.owner_id<>actor and i.flow_ref#>>'{flow,flowId}'=any(flow_ids) order by i.owner_id loop
  select a.seq into strict hi from flowme_private.tu_accounts_v1 a where a.owner_id=peer for update;
  for link in select i.id,i.folder_id from flowme_private.tu_flow_imports_v1 i where i.owner_id=peer and i.flow_ref#>>'{flow,flowId}'=any(flow_ids) order by i.id loop
   hi:=hi+1;
   update flowme_private.tu_folders_v1 f set source=marker,ext=f.ext||'{"flow_paused_at":null}'::jsonb,seq=hi,updated_at=statement_timestamp() where f.owner_id=peer and f.id=link.folder_id;
   hi:=hi+1;
   update flowme_private.tu_flow_imports_v1 i set flow_ref=marker,items='[]'::jsonb,paused_at=null,push_choice=null,seq=hi,updated_at=statement_timestamp() where i.owner_id=peer and i.id=link.id;
  end loop;
  update flowme_private.tu_accounts_v1 a set seq=hi,updated_at=statement_timestamp() where a.owner_id=peer;
 end loop;
 with redacted_owners as (
  update flowme_private.tu_migrations_v1 m set discarded=flowme_private.tu_account_redact_v1(m.discarded,flow_ids)
   where m.owner_id<>actor and m.discarded is not null and m.discarded is distinct from flowme_private.tu_account_redact_v1(m.discarded,flow_ids)
   returning m.owner_id
 )
 update flowme_private.tu_accounts_v1 a set seq=a.seq+1,updated_at=statement_timestamp() where a.owner_id in (select x.owner_id from redacted_owners x);
 -- The stage-6 immutable-version trigger allows a cascade only once the native owner row is gone.
 delete from flowme_private.tu_accounts_v1 a where a.owner_id=actor;
 perform flowme_private.tu_account_auth_final_v1();
 if exists(select 1 from auth.users u where u.id=actor) or exists(select 1 from public.flowme_alpha_accounts l where l.owner_id=actor)
  or exists(select 1 from auth.sessions sess where sess.user_id=actor)
  or exists(select 1 from auth.identities i where i.user_id=actor)
  or exists(select 1 from auth.refresh_tokens r where r.user_id::text=actor::text)
  or exists(select 1 from flowme_private.tu_flows_v1 h where h.owner_id=actor) then raise exception using errcode='TU007',message='incomplete';end if;
 delete from flowme_private.tu_erasure_receipts_v1 r where r.completed_at<statement_timestamp()-interval '24 hours';
 insert into flowme_private.tu_erasure_receipts_v1(receipt_digest,completed_at) values(receipt,clock_timestamp());
 return jsonb_build_object('ok',true,'value',jsonb_build_object('state','deleted','receipt',receipt));
exception when foreign_key_violation or insufficient_privilege or sqlstate 'TU007' or undefined_table or undefined_column then return '{"ok":false,"reason":"data-hold"}';
end;$erase$;

-- Called using only the publishable key after the client authenticates its opaque, time-limited ticket at the gateway.
create function flowme_private.tu_account_status_v1(input_text text,signature text) returns jsonb language plpgsql stable security definer set search_path='' set row_security=off
as $status$ declare c jsonb;at_ms bigint:=floor(extract(epoch from statement_timestamp())*1000)::bigint;begin
 if input_text is null or octet_length(input_text)>512 or not flowme_private.tu_account_signature_v1('-','status',input_text,signature)
 then return '{"ok":false,"reason":"invalid"}';end if;
 c:=input_text::jsonb;
 if not flowme_private.tu_keys_internal_v1(c,array['receipt','at'],'{}') or coalesce(c->>'receipt','') !~ '^[0-9a-f]{64}$' or (c->>'at')::bigint not between at_ms-30000 and at_ms+30000 then return '{"ok":false,"reason":"invalid"}';end if;
 return jsonb_build_object('ok',true,'value',exists(select 1 from flowme_private.tu_erasure_receipts_v1 r where r.receipt_digest=c->>'receipt' and r.completed_at>=statement_timestamp()-interval '24 hours'));
end;$status$;
create function public.flowme_tu_account_prepare_v1() returns jsonb language sql stable security invoker set search_path=''
 as $api$ select flowme_private.tu_account_prepare_v1();$api$;
create function public.flowme_tu_account_delete_v1(input_text text,signature text) returns jsonb language sql volatile security invoker set search_path=''
 as $api$ select flowme_private.tu_account_delete_v1(input_text,signature);$api$;
create function public.flowme_tu_account_status_v1(input_text text,signature text) returns jsonb language sql stable security invoker set search_path=''
 as $api$ select flowme_private.tu_account_status_v1(input_text,signature);$api$;
revoke all on function flowme_private.tu_account_erasure_approved_v1() from public,anon,authenticated,service_role;
revoke all on function flowme_private.tu_account_auth_final_v1() from public,anon,authenticated,service_role;
revoke all on function flowme_private.tu_account_signature_v1(text,text,text,text) from public,anon,authenticated,service_role;
revoke all on function flowme_private.tu_account_scope_v1() from public,anon,authenticated,service_role;
revoke all on function flowme_private.tu_account_clear_v1() from public,anon,authenticated,service_role;
revoke all on function flowme_private.tu_account_prepare_v1() from public,anon,authenticated,service_role;
revoke all on function flowme_private.tu_account_redact_v1(jsonb,text[]) from public,anon,authenticated,service_role;
revoke all on function flowme_private.tu_account_delete_v1(text,text) from public,anon,authenticated,service_role;
revoke all on function flowme_private.tu_account_status_v1(text,text) from public,anon,authenticated,service_role;
revoke all on function public.flowme_tu_account_prepare_v1() from public,anon,authenticated,service_role;
revoke all on function public.flowme_tu_account_delete_v1(text,text) from public,anon,authenticated,service_role;
revoke all on function public.flowme_tu_account_status_v1(text,text) from public,anon,authenticated,service_role;
grant execute on function public.flowme_tu_account_prepare_v1(),flowme_private.tu_account_prepare_v1() to authenticated;
commit;
