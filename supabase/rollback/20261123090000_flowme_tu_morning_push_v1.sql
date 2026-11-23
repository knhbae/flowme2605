-- Undo 20261123090000_flowme_tu_morning_push_v1: stop the 08:00 job, drop the push functions and the subscription table,
-- and restore the account-erase guard from 20261119164000_flowme_tu_account_erase_v1 exactly.
-- Saved subscriptions are deleted (browsers simply stop receiving; nothing else depends on them). The pg_cron and pg_net
-- extensions are left installed (other jobs may use them); drop them by hand only if nothing else does.
-- The Vault secrets flowme_morning_push_url / flowme_morning_push_cron_token are removed separately by the operator.
begin;

select cron.unschedule(jobid) from cron.job where jobname = 'flowme-morning-push';

drop function if exists public.flowme_tu_push_set_v1(jsonb);
drop function if exists public.flowme_tu_push_remove_v1(text);
drop function if exists public.flowme_tu_push_state_v1(text);
drop function if exists public.flowme_tu_push_test_v1(date);
drop function if exists public.flowme_tu_morning_claim_v1(date);
drop function if exists public.flowme_tu_push_drop_v1(jsonb);
drop function if exists flowme_private.tu_push_set_v1(jsonb);
drop function if exists flowme_private.tu_push_remove_v1(text);
drop function if exists flowme_private.tu_push_state_v1(text);
drop function if exists flowme_private.tu_push_test_v1(date);
drop function if exists flowme_private.tu_morning_claim_v1(date);
drop function if exists flowme_private.tu_push_drop_v1(jsonb);
drop function if exists flowme_private.tu_morning_rows_internal_v1(uuid, date);
drop function if exists flowme_private.tu_push_preview_internal_v1(uuid);
drop table if exists flowme_private.tu_push_v1;

-- The guard as it was before (without tu_push_v1). With the table gone, the original lists hold again.
create or replace function flowme_private.tu_account_clear_v1() returns boolean language plpgsql stable security invoker set search_path='' set row_security=off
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
revoke all on function flowme_private.tu_account_clear_v1() from public,anon,authenticated,service_role;

commit;

notify pgrst, 'reload schema';
