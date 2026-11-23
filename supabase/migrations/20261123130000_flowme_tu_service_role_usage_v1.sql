-- FlowMe TU: service_role may use the flowme_private schema (record of a change already applied).
-- ALREADY APPLIED to production by the orchestrator on 2026-11-23, with the owner's approval, after
-- 20261123120000_flowme_tu_push_config_v1: the morning-push Edge Function's RPC answered 403 because service_role had no
-- USAGE on flowme_private, so the invoker wrappers public.flowme_tu_push_config_v1, flowme_tu_morning_claim_v1 and
-- flowme_tu_push_drop_v1 could not reach their flowme_private functions. Re-applying is harmless (GRANT is idempotent).
-- USAGE only lets service_role resolve names in the schema; which functions it may run is still the per-function grants.
grant usage on schema flowme_private to service_role;

notify pgrst, 'reload schema';
