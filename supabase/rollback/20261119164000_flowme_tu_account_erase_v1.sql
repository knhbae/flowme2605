-- Account data can only be restored from an authorized external backup. This rollback removes the capability and its receipt lookup.
begin;
set local lock_timeout='3s';
drop function public.flowme_tu_account_status_v1(text,text);
drop function public.flowme_tu_account_delete_v1(text,text);
drop function public.flowme_tu_account_prepare_v1();
drop function flowme_private.tu_account_status_v1(text,text);
drop function flowme_private.tu_account_delete_v1(text,text);
drop function flowme_private.tu_account_redact_v1(jsonb,text[]);
drop function flowme_private.tu_account_prepare_v1();
drop function flowme_private.tu_account_clear_v1();
drop function flowme_private.tu_account_scope_v1();
drop function flowme_private.tu_account_signature_v1(text,text,text,text);
drop function flowme_private.tu_account_auth_final_v1();
drop function flowme_private.tu_account_erasure_approved_v1();
drop function flowme_private.tu_account_legacy_plan_v1();
drop table flowme_private.tu_erasure_receipts_v1;
commit;
