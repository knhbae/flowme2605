-- Undo 20261123120000_flowme_tu_push_config_v1: drop the Vault config reader and its wrapper.
-- The Vault secrets themselves are left (the 08:00 cron job reads flowme_morning_push_cron_token). Without this function
-- the morning-push Edge Function needs its VAPID_* and MORNING_PUSH_CRON_TOKEN Edge secrets again, or it answers 500.
begin;

drop function if exists public.flowme_tu_push_config_v1();
drop function if exists flowme_private.tu_push_config_v1();

commit;

notify pgrst, 'reload schema';
