-- 20261210120000 부탁 링크 [했어요] (ASK-LINK-v1.md v1.1 '안전 규칙', 12/10 14시대 사용자 DB 변경 승인; 12/10 오후 사용자
-- "숫자만 세기 추가": 누른 사람 수만 센다; Codex 2차 FIX 5·6·8 반영). Not applied by this change: the operator (총괄) backs up, checks, applies and checks
-- again (runbooks/ask-done-db-apply.md).
-- Anyone who opens an ask link presses [했어요] without signing in (one link in a group chat, many people). The sender's list
-- reads "했어요 ✓ · 12/13" for one press and "했어요 3명 · 12/14" (the last day) for more.
-- Safety rules, all enforced here (the app adds nothing the database does not check):
--   1. Each press is one row: the link id, the time, and the sha-256 of a random undo token. The token (64 hex) is returned
--      once, to the pressing browser only; nothing else can remove that row. No name, device, address or device id.
--   2. Double counts are held back only by the receiving browser's own mark (the app) and by limits this database counts
--      itself, from nothing the caller sends: all links 600 calls / min, one link 200 calls / 10 min, and at most 300 presses
--      per link per Seoul day ('full', counted from the press rows). Limit rows are kept one hour at most and deleted by the
--      next call. The count is not an exact head count (one person, two phones).
--   3. No free text: the call takes a link id, one of two words and an undo token; nothing else exists to send.
--   4. The sender turning the link off blocks pressing and undoing: only a live link (head not archived, current version
--      published, unlisted, ext.ask present, not past ext.ask.until in Asia/Seoul) answers; the call locks the head row so
--      a link being turned off at the same moment wins.
-- New objects only: two tables, three private functions, two public wrappers (anon: press/undo; authenticated: my links).
-- No existing function, table, grant or row changes. The check after the apply reads every new object back (function body,
-- flags and grants; table columns, constraints, indexes, row security and grants) against the fingerprints the rollback
-- also checks, so the rollback drops only what this apply made. Rollback: supabase/rollback/20261210120000_flowme_tu_ask_done_v1.sql.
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

-- 1. One row per press: the link, when, and the hash of its undo token. Removed with its link (and so with the sender's account).
create table flowme_private.tu_ask_done_v1(
  flow_id text not null references flowme_private.tu_flows_v1(id) on delete cascade,
  done_at timestamptz not null,
  undo_hash text primary key check (undo_hash ~ '^[0-9a-f]{64}$')
);
create index tu_ask_done_flow_v1 on flowme_private.tu_ask_done_v1(flow_id,done_at);
alter table flowme_private.tu_ask_done_v1 enable row level security;
alter table flowme_private.tu_ask_done_v1 force row level security;
revoke all on table flowme_private.tu_ask_done_v1 from public,anon,authenticated,service_role;

-- 2. Request counts per bucket and time slot: 'g' (all links), 'f:<link>' (one link).
create table flowme_private.tu_ask_rate_v1(
  bucket text not null check (bucket='g' or bucket ~ '^f:flow-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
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

-- 5. The press: 'done' (undo null) answers {ok,undo,at} with a new 64-hex undo token, shown this once; 'undo' (that token)
-- removes that one press and answers {ok,undone}. Else {ok:false,reason:invalid|limited|not-found|full}.
create function flowme_private.tu_ask_done_v1(target text,act text,undo text) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=off
as $done$
declare token text; at_time timestamptz; n integer;
begin
 if target is null or target !~ '^flow-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  or act is null or act not in ('done','undo')
  or (act='done' and undo is not null) or (act='undo' and (undo is null or undo !~ '^[0-9a-f]{64}$'))
 then return '{"ok":false,"reason":"invalid"}';end if;
 -- Limit values live one hour at most.
 delete from flowme_private.tu_ask_rate_v1 r where r.slot<statement_timestamp()-interval '1 hour';
 if not flowme_private.tu_ask_hit_v1('g',600,interval '1 minute') then return '{"ok":false,"reason":"limited"}';end if;
 -- The sender's publish/withdraw updates this head row; waiting here means a link turned off first is seen as off.
 perform 1 from flowme_private.tu_flows_v1 h where h.id=target for share;
 if not flowme_private.tu_ask_live_v1(target) then return '{"ok":false,"reason":"not-found"}';end if;
 if not flowme_private.tu_ask_hit_v1('f:'||target,200,interval '10 minutes') then return '{"ok":false,"reason":"limited"}';end if;
 if act='undo' then
  delete from flowme_private.tu_ask_done_v1 d
   where d.flow_id=target and d.undo_hash=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(undo,'UTF8')),'hex');
  get diagnostics n=row_count;
  return jsonb_build_object('ok',true,'undone',n>0);
 end if;
 -- One link's presses go one at a time, so the day's cap holds exactly. The time is read after the wait (clock, not the
 -- call's start): the day counted and the time stored are the same, and one link's stored times only go forward.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('flowme.tu_ask_done:'||target,0));
 at_time:=pg_catalog.clock_timestamp();
 select count(*) into n from flowme_private.tu_ask_done_v1 d where d.flow_id=target
  and d.done_at>=(pg_catalog.date_trunc('day',at_time at time zone 'Asia/Seoul') at time zone 'Asia/Seoul');
 if n>=300 then return '{"ok":false,"reason":"full"}';end if;
 token:=pg_catalog.replace(pg_catalog.gen_random_uuid()::text,'-','')||pg_catalog.replace(pg_catalog.gen_random_uuid()::text,'-','');
 insert into flowme_private.tu_ask_done_v1(flow_id,done_at,undo_hash)
  values(target,at_time,pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(token,'UTF8')),'hex'));
 return jsonb_build_object('ok',true,'undo',token,'at',at_time);
end;
$done$;
revoke all on function flowme_private.tu_ask_done_v1(text,text,text) from public,anon,authenticated,service_role;

-- 6. Login-free entry (anon only), as public.flowme_tu_flow_public_v1.
create function public.flowme_tu_ask_done_v1(flow_id text,action text,undo text default null) returns jsonb language sql volatile security definer set search_path=''
as $pub$ select flowme_private.tu_ask_done_v1(flow_id,action,undo);$pub$;
revoke all on function public.flowme_tu_ask_done_v1(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.flowme_tu_ask_done_v1(text,text,text) to anon;

-- 7. The sender's own links that were pressed: how many presses and the last one (authenticated, live session).
create function public.flowme_tu_ask_done_mine_v1() returns jsonb language plpgsql stable security definer set search_path='' set row_security=off
as $mine$
declare actor uuid:=auth.uid();
begin
 if actor is null or flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
 return jsonb_build_object('ok',true,'done',coalesce((select jsonb_agg(jsonb_build_object('flowId',x.flow_id,'count',x.n,'last',x.last) order by x.flow_id)
  from (select d.flow_id,count(*) as n,max(d.done_at) as last from flowme_private.tu_ask_done_v1 d
   join flowme_private.tu_flows_v1 h on h.id=d.flow_id where h.owner_id=actor group by d.flow_id) x),'[]'::jsonb));
end;
$mine$;
revoke all on function public.flowme_tu_ask_done_mine_v1() from public,anon,authenticated,service_role;
grant execute on function public.flowme_tu_ask_done_mine_v1() to authenticated;

-- Read every new object back: the same fingerprints the rollback checks before it drops anything (Codex 2차 FIX 6·7).
do $after$
declare got text; want record;
begin
 for want in select * from (values 
   ('f','flowme_private.tu_ask_live_v1(text)','19f83e80c721f1889feab84db8115af0'),
   ('f','flowme_private.tu_ask_hit_v1(text,integer,interval)','a26f060479fb896379174b47e245c83a'),
   ('f','flowme_private.tu_ask_done_v1(text,text,text)','e48737e8e9701e829b2aa461ff0ecc24'),
   ('f','public.flowme_tu_ask_done_v1(text,text,text)','bd8569b81ae89fd82d17a8992dab0541'),
   ('f','public.flowme_tu_ask_done_mine_v1()','2fae4bba4bf9d2f6aebe2cd71ab94dbc'),
   ('t','flowme_private.tu_ask_done_v1','819073587f976c3e9092bf7f9174c524'),
   ('t','flowme_private.tu_ask_rate_v1','0ca89315e7701de3054e08136553bfb7')
  ) w(kind,name,fp)
 loop
  if want.kind='f' then got:=(select md5(concat_ws('|',md5(replace(p.prosrc,E'\r','')),p.prosecdef::text,p.provolatile::text,coalesce(p.proconfig::text,''),
    pg_get_function_result(p.oid),coalesce((select string_agg(y.x,',' order by y.x) from (select coalesce(r.rolname,'public')||':'||a.privilege_type as x
    from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a left join pg_roles r on r.oid=a.grantee
    where a.grantee=0 or r.rolname in ('anon','authenticated','service_role')) y),'')))
   from pg_proc p where p.oid=to_regprocedure(want.name));
  else got:=(select md5(concat_ws('|',c.relkind::text,c.relrowsecurity::text,c.relforcerowsecurity::text,
    (select string_agg(a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull::text||':'||coalesce(pg_get_expr(d.adbin,d.adrelid),''),',' order by a.attnum)
      from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),
    coalesce((select string_agg(k.conname||'='||pg_get_constraintdef(k.oid),',' order by k.conname) from pg_constraint k where k.conrelid=c.oid),''),
    coalesce((select string_agg(pg_get_indexdef(i.indexrelid),',' order by pg_get_indexdef(i.indexrelid)) from pg_index i where i.indrelid=c.oid),''),
    (select count(*) from pg_policy y where y.polrelid=c.oid)::text,
    coalesce((select string_agg(t.tgname,',' order by t.tgname) from pg_trigger t where t.tgrelid=c.oid and not t.tgisinternal),''),
    coalesce((select string_agg(y.x,',' order by y.x) from (select coalesce(r.rolname,'public')||':'||a.privilege_type as x
    from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a left join pg_roles r on r.oid=a.grantee
    where a.grantee=0 or r.rolname in ('anon','authenticated','service_role')) y),'')))
   from pg_class c where c.oid=to_regclass(want.name)); end if;
  if got is distinct from want.fp then raise exception 'AFTER_MISMATCH % expected % got %',want.name,want.fp,got; end if;
 end loop;
 if has_function_privilege('anon','public.flowme_tu_ask_done_mine_v1()','execute')
  or has_function_privilege('authenticated','public.flowme_tu_ask_done_v1(text,text,text)','execute')
  or has_function_privilege('anon','flowme_private.tu_ask_done_v1(text,text,text)','execute')
  or not has_function_privilege('anon','public.flowme_tu_ask_done_v1(text,text,text)','execute')
  or has_table_privilege('anon','flowme_private.tu_ask_done_v1','select')
  or has_table_privilege('anon','flowme_private.tu_ask_rate_v1','select')
 then raise exception 'AFTER_GRANTS wider than planned'; end if;
end;
$after$;

commit;
