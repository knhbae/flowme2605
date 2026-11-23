-- FlowMe TU: morning summary push secrets read from Vault (owner approval 2026-11-23: the orchestrator sets the push
-- secrets without anyone seeing them). Not applied by this change; the operator applies it after 20261123090000.
--
-- Adds
--   flowme_private.tu_push_config_v1()   one row: VAPID public/private key, VAPID subject, cron token, read from
--                                        vault.decrypted_secrets by name                                  (service_role only)
--   public.flowme_tu_push_config_v1()    PostgREST wrapper of the above, for the morning-push Edge Function (service_role only)
--
-- Vault secret names (created by scripts/alpha/push-secrets-to-vault.mjs, values never stored in the repo):
--   flowme_push_vapid_public, flowme_push_vapid_private, flowme_push_vapid_subject,
--   flowme_morning_push_cron_token (the same secret the 08:00 cron job already sends as its bearer token).
-- A secret that does not exist comes back as null; the Edge Function then answers 500 without saying which one.
-- The function owner (the role applying this migration) must be able to read vault.decrypted_secrets, as the cron job does.

begin;

create function flowme_private.tu_push_config_v1()
returns table (vapid_public text, vapid_private text, vapid_subject text, cron_token text)
language sql stable security definer set search_path = ''
as $config$
  select
    (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'flowme_push_vapid_public'),
    (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'flowme_push_vapid_private'),
    (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'flowme_push_vapid_subject'),
    (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'flowme_morning_push_cron_token');
$config$;
revoke all on function flowme_private.tu_push_config_v1() from public, anon, authenticated, service_role;
grant execute on function flowme_private.tu_push_config_v1() to service_role;

-- Same shape as public.flowme_tu_morning_claim_v1: an invoker wrapper, callable by service_role only.
create function public.flowme_tu_push_config_v1()
returns table (vapid_public text, vapid_private text, vapid_subject text, cron_token text)
language sql stable security invoker set search_path = ''
as $$ select c.vapid_public, c.vapid_private, c.vapid_subject, c.cron_token from flowme_private.tu_push_config_v1() c; $$;
revoke all on function public.flowme_tu_push_config_v1() from public, anon, authenticated, service_role;
grant execute on function public.flowme_tu_push_config_v1() to service_role;

commit;

notify pgrst, 'reload schema';
