-- Synthetic owners only, on a disposable database after stage 4 and this migration.
-- In the disposable session set flowme.tu_disposable_rehearsal='yes' explicitly.
begin;
set local lock_timeout='100ms';
set local statement_timeout='5s';
set local row_security=off;
do $verify$
declare ref uuid:=gen_random_uuid();actor uuid:=gen_random_uuid();other_id uuid:=gen_random_uuid();first_id uuid:=gen_random_uuid();
  session_key uuid:=gen_random_uuid();migration_key text:=gen_random_uuid()::text;
  actual_time timestamptz:=clock_timestamp()-interval '15 days';deadline timestamptz:=actual_time+interval '336 hours';
  upcoming timestamptz:=clock_timestamp()+interval '1 day';original jsonb;foreign_value jsonb;reply jsonb;
begin
  if current_setting('flowme.tu_disposable_rehearsal',true) is distinct from 'yes'
    or exists(select 1 from auth.users) or exists(select 1 from public.flowme_alpha_accounts)
    or exists(select 1 from flowme_private.tu_accounts_v1) or exists(select 1 from flowme_private.alpha_command_signing_keys_v1)
    then raise exception 'empty disposable database required';end if;
  lock table auth.users,public.flowme_alpha_accounts,flowme_private.tu_accounts_v1,flowme_private.alpha_command_signing_keys_v1 in share row exclusive mode nowait;
  if exists(select 1 from auth.users) or exists(select 1 from public.flowme_alpha_accounts)
    or exists(select 1 from flowme_private.tu_accounts_v1) or exists(select 1 from flowme_private.alpha_command_signing_keys_v1)
    then raise exception 'empty disposable database required';end if;
  perform 1 from flowme_private.tu_legacy_close_control_v1 where singleton and approved_at is null for update nowait;
  if not found or exists(select 1 from pg_catalog.pg_trigger where tgrelid='public.flowme_alpha_accounts'::regclass and tgname='flowme_tu_legacy_close_v1')
    then raise exception 'isolated unapproved candidate required';end if;
  if has_function_privilege('authenticated','flowme_private.approve_tu_legacy_close_v1(uuid,text,timestamptz)','execute')
    or has_function_privilege('anon','public.flowme_tu_legacy_original_v1()','execute') then raise exception 'approval or original exposed';end if;
  insert into auth.users(id) values(ref),(actor),(other_id),(first_id);
  insert into auth.sessions(id,user_id) values(session_key,actor);
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','is_anonymous',false,
    'session_id',session_key,'exp',floor(extract(epoch from now()))::bigint+3600)::text,true);
  original:=flowme_private.empty_account_v1(actor);
  foreign_value:=flowme_private.empty_account_v1(other_id);
  insert into public.flowme_alpha_accounts(owner_id,account) values(actor,original),(other_id,foreign_value);
  create trigger flowme_tu_legacy_close_v1 before insert or update of account,owner_id on public.flowme_alpha_accounts
    for each row execute function flowme_private.tu_legacy_close_guard_v1();
  insert into flowme_private.tu_accounts_v1(owner_id,state,migration_id,moved_at,return_until)
    values(ref,'moved',migration_key,upcoming-interval '336 hours',upcoming);
  insert into flowme_private.tu_migrations_v1(owner_id,id,status,rules_version,source_revision,source_token,request_hash,preview_digest,
    snapshot,answers,counts,checks,retained_repeat_days,seq_at_commit,committed_at)
    values(ref,migration_key,'committed',1,1,'synthetic','synthetic','synthetic','{}','{}','{}','{}','[]',0,upcoming-interval '336 hours');
  begin
    perform flowme_private.approve_tu_legacy_close_v1(ref,migration_key,upcoming);
    raise exception 'early approval accepted';
  exception when sqlstate 'TU004' then null;end;
  update flowme_private.tu_accounts_v1 set state='returned',moved_at=actual_time,return_until=deadline where owner_id=ref;
  update flowme_private.tu_migrations_v1 set committed_at=actual_time where owner_id=ref;
  begin
    perform flowme_private.approve_tu_legacy_close_v1(ref,migration_key,deadline);
    raise exception 'returned reference accepted';
  exception when sqlstate 'TU004' then null;end;
  update flowme_private.tu_accounts_v1 set state='moved' where owner_id=ref;
  begin
    perform flowme_private.approve_tu_legacy_close_v1(ref,migration_key,deadline-interval '1 hour');
    raise exception 'wrong pin accepted';
  exception when sqlstate 'TU004' then null;end;
  insert into flowme_private.tu_accounts_v1(owner_id,state,moved_at,return_until) values(other_id,'moved',upcoming-interval '336 hours',upcoming);
  begin
    perform flowme_private.approve_tu_legacy_close_v1(ref,migration_key,deadline);
    raise exception 'another open return window accepted';
  exception when sqlstate 'TU004' then if sqlerrm<>'another-return-window-open' then raise;end if;end;
  update flowme_private.tu_accounts_v1 set state='returned' where owner_id=other_id;
  update public.flowme_alpha_accounts set account=original||'{"revision":1}'::jsonb where owner_id=actor;
  original:=original||'{"revision":1}'::jsonb;
  perform flowme_private.approve_tu_legacy_close_v1(ref,migration_key,deadline);
  perform flowme_private.approve_tu_legacy_close_v1(ref,migration_key,deadline);
  if public.flowme_tu_legacy_closed_v1() is not true then raise exception 'approved closure missing';end if;
  if public.flowme_tu_legacy_original_v1() is distinct from original::text then raise exception 'owner raw changed';end if;
  begin
    update public.flowme_alpha_accounts set account=original||'{"revision":2}'::jsonb where owner_id=actor;
    raise exception 'ordinary owner write accepted';
  exception when sqlstate 'TU004' then null;end;
  begin
    update public.flowme_alpha_accounts set account=foreign_value||'{"revision":1}'::jsonb where owner_id=other_id;
    raise exception 'returned owner write accepted';
  exception when sqlstate 'TU004' then null;end;
  begin
    insert into public.flowme_alpha_accounts(owner_id,account) values(first_id,flowme_private.empty_account_v1(first_id));
    raise exception 'first write accepted';
  exception when sqlstate 'TU004' then null;end;
  update public.flowme_alpha_accounts set account=account where owner_id=actor;
  if public.flowme_tu_legacy_original_v1() is distinct from original::text then raise exception 'old reader changed';end if;
  reply:=public.flowme_alpha_lookup_v1('fresh-'||gen_random_uuid()::text);
  if reply is distinct from '{"ok":true,"value":null}'::jsonb then raise exception 'receipt lookup closed';end if;
  -- A move completed after closure still has a future deadline on its account.
  insert into flowme_private.tu_accounts_v1(owner_id,state,migration_id,moved_at,return_until)
    values(actor,'moved',migration_key,now(),now()+interval '336 hours');
  insert into flowme_private.tu_migrations_v1(owner_id,id,status,rules_version,source_revision,source_token,request_hash,preview_digest,
    snapshot,answers,counts,checks,retained_repeat_days,seq_at_commit)
    values(actor,migration_key,'committed',1,1,'synthetic','synthetic','synthetic','{}','{}','{}','{}','[]',0);
  if flowme_private.tu_migration_info_v1()->'canReturn' is distinct from 'false'::jsonb then raise exception 'closed return offered';end if;
  begin
    perform flowme_private.tu_migration_act_v1(jsonb_build_object('kind','return','id',migration_key,'expectedCursor',0,'exportDigest','fixture'));
    raise exception 'return after closure accepted';
  exception when sqlstate 'TU004' then if sqlerrm<>'return-closed' then raise;end if;end;
  if not exists(select 1 from flowme_private.tu_accounts_v1 where owner_id=actor and state='moved') then raise exception 'closed return changed account';end if;
  delete from public.flowme_alpha_accounts where owner_id=other_id;
  delete from flowme_private.tu_accounts_v1 where owner_id=ref;
  if public.flowme_tu_legacy_closed_v1() is not true then raise exception 'reference deletion reopened all writers';end if;
end;
$verify$;
rollback;
