-- Apply only after separate approval to delete the authenticated caller's login, non-cascading owner rows and former publications.
begin;
set local lock_timeout='3s';
do $permissions$ begin
 if not has_table_privilege(current_user,'auth.users','DELETE') then raise insufficient_privilege;end if;
end;$permissions$;
create or replace function flowme_private.tu_account_auth_final_v1() returns void language plpgsql volatile security invoker set search_path='' set row_security=off
as $approved$
declare actor uuid:=auth.uid();legacy_plan jsonb;
begin
 if actor is null or flowme_private.live_session_v1() is not true then raise insufficient_privilege;end if;
 legacy_plan:=flowme_private.tu_account_legacy_plan_v1();if legacy_plan is null then raise exception using errcode='TU007',message='legacy references changed';end if;
 if (legacy_plan->>'count')::integer>0 then
  update flowme_private.alpha_social_state_v1 s set repository=legacy_plan->'repository',revision=s.revision+1 where s.id;
  if not found then raise exception using errcode='TU007',message='missing shared repository';end if;
 end if;
 delete from flowme_private.alpha_official_identities_v1 x where x.owner_id=actor;
 delete from flowme_private.alpha_preservation_archives_v1 x where x.owner_id=actor;
 delete from flowme_private.alpha_social_rate_v1 x where x.owner_id=actor;
 delete from flowme_private.alpha_social_identities_v1 x where x.owner_id=actor;
 delete from flowme_private.alpha_operations_v1 x where x.owner_id=actor;
 delete from public.flowme_alpha_accounts x where x.owner_id=actor;
 delete from auth.users u where u.id=actor;
 if not found then raise exception using errcode='TU007',message='missing-identity';end if;
end;$approved$;
revoke all on function flowme_private.tu_account_auth_final_v1() from public,anon,authenticated,service_role;
create or replace function flowme_private.tu_account_erasure_approved_v1() returns boolean language sql stable security invoker set search_path=''
as $approved$ select true;$approved$;
grant execute on function public.flowme_tu_account_delete_v1(text,text),flowme_private.tu_account_delete_v1(text,text) to authenticated;
-- Only this argument-only, signed receipt lookup needs to remain callable after the account has gone.
alter function public.flowme_tu_account_status_v1(text,text) security definer;
grant execute on function public.flowme_tu_account_status_v1(text,text) to anon;
commit;
