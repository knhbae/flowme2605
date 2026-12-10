-- Rollback of 20261210120000_flowme_tu_ask_done_v1 (부탁 링크 [했어요]). Removes the two tables and five functions the
-- migration made, nothing else. The pressed marks (tu_ask_done_v1 rows: link id + time) go with it; the guard prints how
-- many. Senders' lists then show '보냄' again. The app must have the [했어요] switch off first (runbook 8절).
-- HOLD (nothing changed) when a function was changed after the apply, or when another function's body now names a
-- tu_ask_ object (a new caller would break). Running it again after a rollback is a no-op.
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $guard$
declare got text; want record; present integer:=0; n bigint;
begin
 for want in select * from (values
   ('flowme_private.tu_ask_live_v1(text)','d022cb7c6eff738c949ae80431f304fc'),
   ('flowme_private.tu_ask_hit_v1(text,integer,interval)','5fca629baccbc2e8211fb829bf5b6dfc'),
   ('flowme_private.tu_ask_done_v1(text,text,text)','72f4075c739b23d4ae3b3d1234b0ade6'),
   ('public.flowme_tu_ask_done_v1(text,text,text)','c3686b4eeb49304d4e29944ac3f084f7'),
   ('public.flowme_tu_ask_done_mine_v1()','9ebec2a0c84c8859069a1e9215a3b7bd')) w(sig,md5)
 loop
  if to_regprocedure(want.sig) is null then continue; end if;
  present:=present+1;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure(want.sig);
  if got is distinct from want.md5 then raise exception 'HOLD % changed after apply: expected % got %',want.sig,want.md5,got; end if;
 end loop;
 if exists(select 1 from pg_proc p join pg_namespace s on s.oid=p.pronamespace
   where s.nspname in ('public','flowme_private') and p.prosrc ~ 'tu_ask_'
     and p.oid not in (select o from (values (to_regprocedure('flowme_private.tu_ask_live_v1(text)')),
       (to_regprocedure('flowme_private.tu_ask_hit_v1(text,integer,interval)')),(to_regprocedure('flowme_private.tu_ask_done_v1(text,text,text)')),
       (to_regprocedure('public.flowme_tu_ask_done_v1(text,text,text)')),(to_regprocedure('public.flowme_tu_ask_done_mine_v1()'))) x(o) where o is not null))
 then raise exception 'HOLD another function now calls a tu_ask_ object; remove that caller first'; end if;
 if to_regclass('flowme_private.tu_ask_done_v1') is not null then
  execute 'select count(*) from flowme_private.tu_ask_done_v1' into n;
  raise notice 'ASK_DONE_ROWS % (removed with the table)',n;
 elsif present=0 and to_regclass('flowme_private.tu_ask_rate_v1') is null then
  raise notice 'NOTHING_TO_ROLL_BACK';
 end if;
end;
$guard$;

drop function if exists public.flowme_tu_ask_done_mine_v1();
drop function if exists public.flowme_tu_ask_done_v1(text,text,text);
drop function if exists flowme_private.tu_ask_done_v1(text,text,text);
drop function if exists flowme_private.tu_ask_hit_v1(text,integer,interval);
drop function if exists flowme_private.tu_ask_live_v1(text);
drop table if exists flowme_private.tu_ask_rate_v1;
drop table if exists flowme_private.tu_ask_done_v1;

do $after$
begin
 if to_regclass('flowme_private.tu_ask_done_v1') is not null or to_regclass('flowme_private.tu_ask_rate_v1') is not null
  or to_regprocedure('public.flowme_tu_ask_done_v1(text,text,text)') is not null or to_regprocedure('public.flowme_tu_ask_done_mine_v1()') is not null
  or to_regprocedure('flowme_private.tu_ask_done_v1(text,text,text)') is not null then
  raise exception 'AFTER_MISMATCH rollback left an object';
 end if;
end;
$after$;

commit;
