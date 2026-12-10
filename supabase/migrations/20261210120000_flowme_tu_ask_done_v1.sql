-- 20261210120000 부탁 링크 [했어요] (ASK-LINK-v1.md v1.1 '안전 규칙', 12/10 14시대 사용자 DB 변경 승인). Not applied by this
-- change: the operator (총괄) backs up, checks, applies and checks again (runbooks/ask-done-db-apply.md).
-- The receiver of an ask link presses [했어요] once without signing in; the sender's list then reads "했어요 ✓ · 12/13".
-- Safety rules, all enforced here (the app adds nothing the database does not check):
--   1. Once per link token: one row per link (flow id), insert-or-keep; pressing again keeps the first time. Only the
--      page's [되돌리기] ('undo') removes it.
--   2. Request limits: per link 20 / 10 min, per connection 30 / 10 min, all links 600 / min. The connection is a
--      64-hex key the app's server derives (keyed hash, never the address itself); limit rows are kept one hour at most
--      and deleted by the next call.
--   3. No free text: the call takes a link id, one of three words and that key; nothing else exists to send.
--   4. Only the time is stored: tu_ask_done_v1 has the link id and done_at, nothing about the receiver.
--   5. The sender turning the link off blocks it: only a live link (head not archived, current version published,
--      unlisted, ext.ask present, not past ext.ask.until in Asia/Seoul) answers; the press locks the head row so a
--      link being turned off at the same moment wins.
-- New objects only: two tables, three private functions, two public wrappers (anon: press; authenticated: my links).
-- No existing function, table, grant or row changes. Rollback: supabase/rollback/20261210120000_flowme_tu_ask_done_v1.sql.
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $guard$
begin
  if to_regclass('flowme_private.tu_flows_v1') is null or to_regclass('flowme_private.tu_flow_versions_v1') is null
     or to_regprocedure('flowme_private.live_session_v1()') is null then
    raise exception 'HOLD base missing: tu_flows_v1, tu_flow_versions_v1 and live_session_v1() must exist';
  end if;
  if to_regclass('flowme_private.tu_ask_done_v1') is not null or to_regclass('flowme_private.tu_ask_rate_v1') is not null
     or to_regprocedure('flowme_private.tu_ask_live_v1(text)') is not null
     or to_regprocedure('flowme_private.tu_ask_hit_v1(text,integer,interval)') is not null
     or to_regprocedure('flowme_private.tu_ask_done_v1(text,text,text)') is not null
     or to_regprocedure('public.flowme_tu_ask_done_v1(text,text,text)') is not null
     or to_regprocedure('public.flowme_tu_ask_done_mine_v1()') is not null then
    raise exception 'HOLD already applied (or partly): read the fingerprints (runbook 5절) before anything else';
  end if;
end;
$guard$;

-- 1. One row per link: when it was pressed. Removed with its link (and so with the sender's account).
create table flowme_private.tu_ask_done_v1(
  flow_id text primary key references flowme_private.tu_flows_v1(id) on delete cascade,
  done_at timestamptz not null
);
alter table flowme_private.tu_ask_done_v1 enable row level security;
alter table flowme_private.tu_ask_done_v1 force row level security;
revoke all on table flowme_private.tu_ask_done_v1 from public,anon,authenticated,service_role;

-- 2. Request counts per bucket and time slot: 'g' (all), 'f:<link>' (one link), 'c:<64 hex>' (one connection key).
create table flowme_private.tu_ask_rate_v1(
  bucket text not null check (bucket='g' or bucket ~ '^f:flow-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' or bucket ~ '^c:[0-9a-f]{64}$'),
  slot timestamptz not null,
  hits integer not null check (hits>0),
  primary key(bucket,slot)
);
create index tu_ask_rate_slot_v1 on flowme_private.tu_ask_rate_v1(slot);
alter table flowme_private.tu_ask_rate_v1 enable row level security;
alter table flowme_private.tu_ask_rate_v1 force row level security;
revoke all on table flowme_private.tu_ask_rate_v1 from public,anon,authenticated,service_role;

-- 3. A link [했어요] may touch. The end day is compared as text (yyyy-mm-dd), so a bad value never raises.
create function flowme_private.tu_ask_live_v1(target text) returns boolean language sql stable security definer set search_path='' set row_security=off
as $live$
 select exists(select 1 from flowme_private.tu_flows_v1 h join flowme_private.tu_flow_versions_v1 v
   on v.owner_id=h.owner_id and v.flow_id=h.id and v.id=h.current_version_id
  where h.id=target and not h.archived and v.status='published' and v.ext->>'visibility'='unlisted'
    and jsonb_typeof(v.ext->'ask')='object'
    and (v.ext#>>'{ask,until}' is null
      or (v.ext#>>'{ask,until}' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        and to_char(statement_timestamp() at time zone 'Asia/Seoul','YYYY-MM-DD')<=v.ext#>>'{ask,until}')));
$live$;
revoke all on function flowme_private.tu_ask_live_v1(text) from public,anon,authenticated,service_role;

-- 4. Count one request in a bucket's current slot; true while within the cap.
create function flowme_private.tu_ask_hit_v1(b text,cap integer,width interval) returns boolean language plpgsql volatile security definer set search_path='' set row_security=off
as $hit$
declare n integer;
begin
 insert into flowme_private.tu_ask_rate_v1 as r(bucket,slot,hits)
  values(b,pg_catalog.date_bin(width,statement_timestamp(),timestamptz '2000-01-01 00:00:00+00'),1)
  on conflict(bucket,slot) do update set hits=r.hits+1 returning r.hits into n;
 return n<=cap;
end;
$hit$;
revoke all on function flowme_private.tu_ask_hit_v1(text,integer,interval) from public,anon,authenticated,service_role;

-- 5. The press: 'read' | 'done' | 'undo'. Answers {ok,done,at} or {ok:false,reason:invalid|limited|not-found}.
create function flowme_private.tu_ask_done_v1(target text,act text,client text) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=off
as $done$
declare at_time timestamptz;
begin
 if target is null or target !~ '^flow-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  or act is null or act not in ('read','done','undo') or (client is not null and client !~ '^[0-9a-f]{64}$')
 then return '{"ok":false,"reason":"invalid"}';end if;
 -- Limit values live one hour at most.
 delete from flowme_private.tu_ask_rate_v1 r where r.slot<statement_timestamp()-interval '1 hour';
 if not flowme_private.tu_ask_hit_v1('g',600,interval '1 minute')
  or not flowme_private.tu_ask_hit_v1('f:'||target,20,interval '10 minutes')
  or (client is not null and not flowme_private.tu_ask_hit_v1('c:'||client,30,interval '10 minutes'))
 then return '{"ok":false,"reason":"limited"}';end if;
 -- The sender's publish/withdraw updates this head row; waiting here means a link turned off first is seen as off.
 perform 1 from flowme_private.tu_flows_v1 h where h.id=target for share;
 if not flowme_private.tu_ask_live_v1(target) then return '{"ok":false,"reason":"not-found"}';end if;
 if act='done' then
  insert into flowme_private.tu_ask_done_v1(flow_id,done_at) values(target,statement_timestamp()) on conflict(flow_id) do nothing;
 elsif act='undo' then
  delete from flowme_private.tu_ask_done_v1 d where d.flow_id=target;
 end if;
 select d.done_at into at_time from flowme_private.tu_ask_done_v1 d where d.flow_id=target;
 return jsonb_build_object('ok',true,'done',at_time is not null,'at',at_time);
end;
$done$;
revoke all on function flowme_private.tu_ask_done_v1(text,text,text) from public,anon,authenticated,service_role;

-- 6. Login-free entry (anon only), as public.flowme_tu_flow_public_v1.
create function public.flowme_tu_ask_done_v1(flow_id text,action text,client text default null) returns jsonb language sql volatile security definer set search_path=''
as $pub$ select flowme_private.tu_ask_done_v1(flow_id,action,client);$pub$;
revoke all on function public.flowme_tu_ask_done_v1(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.flowme_tu_ask_done_v1(text,text,text) to anon;

-- 7. The sender's own links that were pressed (authenticated, live session).
create function public.flowme_tu_ask_done_mine_v1() returns jsonb language plpgsql stable security definer set search_path='' set row_security=off
as $mine$
declare actor uuid:=auth.uid();
begin
 if actor is null or flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
 return jsonb_build_object('ok',true,'done',coalesce((select jsonb_agg(jsonb_build_object('flowId',d.flow_id,'at',d.done_at) order by d.flow_id)
  from flowme_private.tu_ask_done_v1 d join flowme_private.tu_flows_v1 h on h.id=d.flow_id where h.owner_id=actor),'[]'::jsonb));
end;
$mine$;
revoke all on function public.flowme_tu_ask_done_mine_v1() from public,anon,authenticated,service_role;
grant execute on function public.flowme_tu_ask_done_mine_v1() to authenticated;

do $after$
declare got text; want record;
begin
 for want in select * from (values
   ('flowme_private.tu_ask_live_v1(text)','d022cb7c6eff738c949ae80431f304fc'),
   ('flowme_private.tu_ask_hit_v1(text,integer,interval)','5fca629baccbc2e8211fb829bf5b6dfc'),
   ('flowme_private.tu_ask_done_v1(text,text,text)','72f4075c739b23d4ae3b3d1234b0ade6'),
   ('public.flowme_tu_ask_done_v1(text,text,text)','c3686b4eeb49304d4e29944ac3f084f7'),
   ('public.flowme_tu_ask_done_mine_v1()','9ebec2a0c84c8859069a1e9215a3b7bd')) w(sig,md5)
 loop
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure(want.sig);
  if got is distinct from want.md5 then raise exception 'AFTER_MISMATCH % expected % got %',want.sig,want.md5,got; end if;
 end loop;
 if has_function_privilege('anon','public.flowme_tu_ask_done_mine_v1()','execute')
  or has_function_privilege('authenticated','public.flowme_tu_ask_done_v1(text,text,text)','execute')
  or has_function_privilege('anon','flowme_private.tu_ask_done_v1(text,text,text)','execute')
  or has_table_privilege('anon','flowme_private.tu_ask_done_v1','select')
  or has_table_privilege('anon','flowme_private.tu_ask_rate_v1','select')
 then raise exception 'AFTER_GRANTS wider than planned'; end if;
end;
$after$;

commit;
