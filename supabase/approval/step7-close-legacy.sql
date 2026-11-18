-- 새 가입 경로 결정 전 실행 금지. 결정한 뒤 flowme.legacy_signup_path_reviewed='yes'를 명시한다.
-- Separate owner approval only. This file sets no defaults, selects no reference user
-- and writes nothing unless the operator supplied the exact reviewed pin in this session.
begin;
set local lock_timeout='2s';
do $decision$
begin
  if current_setting('flowme.legacy_close_approval',true) is distinct from 'approved' then
    raise exception 'separate-approval-required';
  end if;
  if current_setting('flowme.legacy_signup_path_reviewed',true) is distinct from 'yes' then
    raise exception 'new-signup-path-decision-required';
  end if;
  if not exists(select 1 from pg_catalog.pg_trigger where tgrelid='public.flowme_alpha_accounts'::regclass and tgname='flowme_tu_legacy_close_v1') then
    if exists(select 1 from flowme_private.tu_legacy_close_control_v1 where singleton and approved_at is not null) then
      raise exception 'previously-approved-guard-missing';
    end if;
    create trigger flowme_tu_legacy_close_v1 before insert or update of account,owner_id on public.flowme_alpha_accounts
      for each row execute function flowme_private.tu_legacy_close_guard_v1();
  end if;
  perform flowme_private.approve_tu_legacy_close_v1(
    nullif(current_setting('flowme.legacy_reference_owner',true),'')::uuid,
    nullif(current_setting('flowme.legacy_reference_migration',true),''),
    nullif(current_setting('flowme.legacy_reference_until',true),'')::timestamptz);
  if public.flowme_tu_legacy_closed_v1() is not true then raise exception 'installed-guard-not-active';end if;
  if flowme_private.tu_migration_info_v1()->'legacyClosed' is distinct from 'true'::jsonb then
    raise exception 'stage4-return-gate-required';
  end if;
end;
$decision$;
grant execute on function public.flowme_tu_legacy_closed_v1() to anon;
commit;
