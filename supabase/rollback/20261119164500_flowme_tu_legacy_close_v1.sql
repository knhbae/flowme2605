-- Separately approved rollback. The stage 4 moved-account guard stays in place.
begin;
set local lock_timeout='2s';
revoke execute on function public.flowme_tu_legacy_closed_v1() from anon;
drop trigger if exists flowme_tu_legacy_close_v1 on public.flowme_alpha_accounts;
drop function flowme_private.tu_legacy_close_guard_v1();
drop function public.flowme_tu_legacy_original_v1();
drop function public.flowme_tu_legacy_closed_v1();
drop function flowme_private.approve_tu_legacy_close_v1(uuid,text,timestamptz);
drop table flowme_private.tu_legacy_close_control_v1;
commit;
