begin;
set local lock_timeout='3s';
revoke execute on function public.flowme_tu_account_delete_v1(text,text),flowme_private.tu_account_delete_v1(text,text) from authenticated;
revoke execute on function public.flowme_tu_account_status_v1(text,text) from anon;
alter function public.flowme_tu_account_status_v1(text,text) security invoker;
create or replace function flowme_private.tu_account_erasure_approved_v1() returns boolean language sql stable security invoker set search_path=''
as $closed$ select false;$closed$;
create or replace function flowme_private.tu_account_auth_final_v1() returns void language plpgsql volatile security invoker set search_path=''
as $closed$ begin raise insufficient_privilege;end;$closed$;
commit;
