-- Disposable local PG on 3117, v2 installed and step7-open-account-erasure applied.
-- Run twice with psql -v notes=0 and -v notes=1. All fixture writes roll back.
\set ON_ERROR_STOP on
begin;
select set_config('qa.notes', :'notes', true);
do $fixture$
declare
  actor uuid:=gen_random_uuid(); peer uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
  signing_key bytea:=extensions.gen_random_bytes(32); receipt text:=encode(extensions.gen_random_bytes(32),'hex');
  scope jsonb; ticket text; signature text; reply jsonb; n int:=current_setting('qa.notes')::int;
begin
  if inet_server_addr() <> '127.0.0.1' or inet_server_port() <> 3117 or n not in (0,1)
     or exists(select from flowme_private.alpha_command_signing_keys_v1)
     or not flowme_private.tu_account_erasure_approved_v1() then raise exception 'expected disposable approved fixture'; end if;
  insert into flowme_private.alpha_command_signing_keys_v1 values(true,signing_key);
  insert into auth.users(id) values(actor),(peer);
  insert into auth.sessions(id,user_id,created_at) values(sid,actor,now());
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'session_id',sid,'role','authenticated')::text,true);
  insert into flowme_private.tu_accounts_v1(owner_id,state,epoch,seq) values(actor,'moved',1,2),(peer,'moved',1,2);
  insert into flowme_private.tu_tasks_v1(owner_id,id,title,sort_key,seq)
    values(actor,'task-1','내 할 일','A',1),(peer,'task-1','다른 계정','A',1);
  insert into flowme_private.tu_record_notes_v1(owner_id,target_type,target_id,day,fields,seq,at_ms,device_id)
    select id,'task','task-1',current_date,'{"note":"진행 메모"}',2,1,'device-test'
    from (values(actor),(peer)) owners(id) where n=1;
  if (select count(*) from flowme_private.tu_record_notes_v1) <> 2*n then raise exception 'unexpected fixture notes'; end if;

  create table flowme_private.qa_unreviewed_owner(owner_id uuid);
  set local role authenticated;
  scope:=public.flowme_tu_account_prepare_v1();
  reset role;
  if scope->>'reason' is distinct from 'data-hold' then raise exception 'unknown owner table admitted'; end if;
  drop table flowme_private.qa_unreviewed_owner;
  create table flowme_private.qa_unreviewed_child(parent uuid references flowme_private.tu_accounts_v1(owner_id));
  set local role authenticated;
  scope:=public.flowme_tu_account_prepare_v1();
  reset role;
  if scope->>'reason' is distinct from 'data-hold' then raise exception 'unknown FK child admitted'; end if;
  drop table flowme_private.qa_unreviewed_child;

  set local role authenticated;
  scope:=public.flowme_tu_account_prepare_v1();
  reset role;
  if scope#>>'{value,owner}' is distinct from actor::text then raise exception 'notes=% prepare=%',n,scope; end if;
  ticket:=(((scope->'value')-'counts'-'owner') || jsonb_build_object('issued',floor(extract(epoch from clock_timestamp())*1000)::bigint,
    'receipt',receipt,'confirmation','지우기','exportChoice','downloaded'))::text;
  signature:=encode(extensions.hmac(convert_to(actor::text||E'\nflowme-tu-account-delete/1\n'||ticket,'UTF8'),signing_key,'sha256'),'hex');
  set local role authenticated;
  reply:=public.flowme_tu_account_delete_v1(ticket,signature);
  reset role;
  if reply#>>'{value,state}' is distinct from 'deleted' or reply#>>'{value,receipt}' is distinct from receipt
     or exists(select from auth.users where id=actor) or exists(select from auth.sessions where user_id=actor)
     or exists(select from flowme_private.tu_accounts_v1 where owner_id=actor)
     or exists(select from flowme_private.tu_record_notes_v1 where owner_id=actor)
     or not exists(select from auth.users where id=peer)
     or (select count(*) from flowme_private.tu_record_notes_v1 where owner_id=peer and fields->>'note'='진행 메모')<>n
     then raise exception 'notes=% delete=% or incorrect remaining rows',n,reply; end if;
  raise notice 'owner notes=% before prepare, confirmed deleted, peer retained % notes',n,n;
end;
$fixture$;
rollback;
