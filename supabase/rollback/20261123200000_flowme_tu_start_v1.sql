-- Undo 20261123200000_flowme_tu_start_v1: new sign-ups can no longer start in the new structure by themselves.
-- Accounts it already created stay as ordinary new-structure accounts (settings tu_start = new-v1); remove one with the
-- account deletion flow or scripts/alpha/tu-disable-account.sql if needed. The app must stop calling the function first,
-- or a new account sees the "새 화면으로 옮길 수 있어요" gate again.
begin;
set local lock_timeout='2s';

drop function if exists public.flowme_tu_start_v1();
drop function if exists flowme_private.tu_start_v1();

commit;

notify pgrst, 'reload schema';
