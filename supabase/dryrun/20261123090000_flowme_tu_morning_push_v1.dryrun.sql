-- Only for a separately approved disposable database, after 20261123090000_flowme_tu_morning_push_v1 is applied.
-- Checks: the preview gate, one owner per endpoint, once-a-day claim, owner-scoped drop, and that account erasure is not
-- held by the new table (guard true, cascade removes the rows). Everything is rolled back.
begin;
set local lock_timeout='3s';
set local statement_timeout='45s';
do $fixture$
declare a uuid:=gen_random_uuid();b uuid:=gen_random_uuid();sa uuid:=gen_random_uuid();sb uuid:=gen_random_uuid();
 ep text:='https://fcm.googleapis.com/fcm/send/dryrun-'||gen_random_uuid();
 sub jsonb;reply jsonb;claimed jsonb;
begin
 insert into auth.users(id) values(a),(b);
 insert into auth.sessions(id,user_id,created_at) values(sa,a,now()),(sb,b,now());
 insert into flowme_private.tu_accounts_v1(owner_id,state,epoch,seq,settings) values(a,'moved',1,1,'{"ui_preview":"today-v4"}'),(b,'moved',1,1,'{}');
 sub:=jsonb_build_object('endpoint',ep,'p256dh','B'||repeat('x',86),'auth',repeat('y',22));
 -- b has no preview flag: refused.
 perform set_config('request.jwt.claim.sub',b::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'session_id',sb,'role','authenticated','is_anonymous',false,'exp',extract(epoch from now())::bigint+3600)::text,true);
 set local role authenticated;reply:=public.flowme_tu_push_set_v1(sub);reset role;
 if reply->>'reason' is distinct from 'not-enabled' then raise exception 'preview gate missing: %',reply;end if;
 -- a saves it, then b gets the flag and saves the same endpoint: one owner (b).
 perform set_config('request.jwt.claim.sub',a::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'session_id',sa,'role','authenticated','is_anonymous',false,'exp',extract(epoch from now())::bigint+3600)::text,true);
 set local role authenticated;reply:=public.flowme_tu_push_set_v1(sub);reset role;
 if reply->>'ok' is distinct from 'true' then raise exception 'save failed: %',reply;end if;
 set local role authenticated;reply:=public.flowme_tu_push_set_v1(sub||'{"endpoint":"https://evil.example/x"}');reset role;
 if reply->>'reason' is distinct from 'invalid' then raise exception 'unknown push host accepted';end if;
 update flowme_private.tu_accounts_v1 set settings='{"ui_preview":"today-v4"}' where owner_id=b;
 perform set_config('request.jwt.claim.sub',b::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'session_id',sb,'role','authenticated','is_anonymous',false,'exp',extract(epoch from now())::bigint+3600)::text,true);
 set local role authenticated;reply:=public.flowme_tu_push_set_v1(sub);reset role;
 if (select count(*) from flowme_private.tu_push_v1 p where p.endpoint=ep)<>1 or not exists(select 1 from flowme_private.tu_push_v1 p where p.endpoint=ep and p.owner_id=b)
 then raise exception 'endpoint not moved to one owner';end if;
 -- Once a day: the second claim on the same day returns nothing.
 set local role service_role;claimed:=public.flowme_tu_morning_claim_v1(current_date);reset role;
 if jsonb_array_length(claimed)<>1 then raise exception 'first claim: %',claimed;end if;
 set local role service_role;claimed:=public.flowme_tu_morning_claim_v1(current_date);reset role;
 if jsonb_array_length(claimed)<>0 then raise exception 'claimed twice on one day';end if;
 -- The same owner saving the same endpoint again keeps today's mark (b is still the session user here).
 set local role authenticated;reply:=public.flowme_tu_push_set_v1(sub);reset role;
 set local role service_role;claimed:=public.flowme_tu_morning_claim_v1(current_date);reset role;
 if jsonb_array_length(claimed)<>0 then raise exception 'same owner saving again sends twice';end if;
 -- Drop is owner-scoped: a's pair does not remove b's row.
 set local role service_role;reply:=public.flowme_tu_push_drop_v1(jsonb_build_array(jsonb_build_object('owner',a,'endpoint',ep)));reset role;
 if not exists(select 1 from flowme_private.tu_push_v1 p where p.endpoint=ep) then raise exception 'drop crossed owners';end if;
 -- Account erasure is not held by the new table, and the cascade removes it.
 if flowme_private.tu_account_clear_v1() is not true then raise exception 'tu_account_clear_v1() is not true with tu_push_v1 present';end if;
 delete from flowme_private.tu_accounts_v1 where owner_id=b;
 if exists(select 1 from flowme_private.tu_push_v1 p where p.owner_id=b) then raise exception 'cascade did not remove the subscription';end if;
end;$fixture$;
rollback;
