-- Separate owner approval only. This file sets no defaults, selects no reference user
-- and writes nothing unless the operator supplied the exact reviewed pin in this session.
begin;
set local lock_timeout='2s';
do $decision$
begin
  if current_setting('flowme.legacy_close_approval',true) is distinct from 'approved' then
    raise exception 'separate-approval-required';
  end if;
  perform flowme_private.approve_tu_legacy_close_v1(
    nullif(current_setting('flowme.legacy_reference_owner',true),'')::uuid,
    nullif(current_setting('flowme.legacy_reference_migration',true),''),
    nullif(current_setting('flowme.legacy_reference_until',true),'')::timestamptz);
  if public.flowme_tu_legacy_closed_v1() is not true then raise exception 'installed-guard-not-active';end if;
end;
$decision$;
commit;
