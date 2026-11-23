-- Undo 20261123130000_flowme_tu_service_role_usage_v1. After this the morning push stops working: the Edge Function's
-- calls to flowme_tu_push_config_v1, flowme_tu_morning_claim_v1 and flowme_tu_push_drop_v1 answer 403 again.
-- Roll back 20261123120000 and 20261123090000 first, or the 08:00 job fails every day.
revoke usage on schema flowme_private from service_role;

notify pgrst, 'reload schema';
