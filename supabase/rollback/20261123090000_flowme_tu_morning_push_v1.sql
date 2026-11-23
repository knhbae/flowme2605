-- Undo 20261123090000_flowme_tu_morning_push_v1: stop the 08:00 job, drop the push functions and the subscription table.
-- Saved subscriptions are deleted (browsers simply stop receiving; nothing else depends on them). The pg_cron and pg_net
-- extensions are left installed (other jobs may use them); drop them by hand only if nothing else does.
-- The Vault secrets flowme_morning_push_url / flowme_morning_push_cron_token are removed separately by the operator.
begin;

select cron.unschedule(jobid) from cron.job where jobname = 'flowme-morning-push';

drop function if exists public.flowme_tu_push_set_v1(jsonb);
drop function if exists public.flowme_tu_push_remove_v1(text);
drop function if exists public.flowme_tu_push_state_v1(text);
drop function if exists public.flowme_tu_push_test_v1(date);
drop function if exists public.flowme_tu_morning_v1(date);
drop function if exists public.flowme_tu_push_drop_v1(text[]);
drop function if exists flowme_private.tu_push_set_v1(jsonb);
drop function if exists flowme_private.tu_push_remove_v1(text);
drop function if exists flowme_private.tu_push_state_v1(text);
drop function if exists flowme_private.tu_push_test_v1(date);
drop function if exists flowme_private.tu_morning_v1(date);
drop function if exists flowme_private.tu_push_drop_v1(text[]);
drop function if exists flowme_private.tu_morning_rows_internal_v1(uuid, date);
drop table if exists flowme_private.tu_push_v1;

commit;
