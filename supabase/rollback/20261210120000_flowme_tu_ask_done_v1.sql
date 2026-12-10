-- Rollback of 20261210120000_flowme_tu_ask_done_v1 (부탁 링크 [했어요]). Removes the two tables and five functions the
-- migration made, nothing else. The presses (tu_ask_done_v1 rows: link id + time + undo hash) go with it; the guard prints how
-- many. Senders' lists then show '보냄' again. The app must have the [했어요] switch off first (runbook 8절).
-- HOLD (nothing changed) when a function was changed after the apply, or when another function's body now names a
-- tu_ask_ object (a new caller would break). Running it again after a rollback is a no-op.
-- Codex 1차 FIX 4 (12/10): the same guard as the apply. Only the whole set the apply made is removed: all five functions
-- (fingerprints as applied) and both tables (their columns as made). Some but not all of them, or a table of the same
-- name with other columns: HOLD, nothing dropped (the apply holds on such a state too).
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $guard$
declare got text; want record; present integer:=0; tables integer:=0; n bigint; cols text;
begin
 for want in select * from (values
   ('flowme_private.tu_ask_live_v1(text)','d022cb7c6eff738c949ae80431f304fc'),
   ('flowme_private.tu_ask_hit_v1(text,integer,interval)','5fca629baccbc2e8211fb829bf5b6dfc'),
   ('flowme_private.tu_ask_done_v1(text,text,text,text)','717f1442786204c312d027146d93e5c0'),
   ('public.flowme_tu_ask_done_v1(text,text,text,text)','bcb4124fd786e3a5489ff84c1005d4ea'),
   ('public.flowme_tu_ask_done_mine_v1()','12f3f06f7e72a7e4cab38fa6773b6e6d')) w(sig,md5)
 loop
  if to_regprocedure(want.sig) is null then continue; end if;
  present:=present+1;
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure(want.sig);
  if got is distinct from want.md5 then raise exception 'HOLD % changed after apply: expected % got %',want.sig,want.md5,got; end if;
 end loop;
 if exists(select 1 from pg_proc p join pg_namespace s on s.oid=p.pronamespace
   where s.nspname in ('public','flowme_private') and p.prosrc ~ 'tu_ask_'
     and p.oid not in (select o from (values (to_regprocedure('flowme_private.tu_ask_live_v1(text)')),
       (to_regprocedure('flowme_private.tu_ask_hit_v1(text,integer,interval)')),(to_regprocedure('flowme_private.tu_ask_done_v1(text,text,text,text)')),
       (to_regprocedure('public.flowme_tu_ask_done_v1(text,text,text,text)')),(to_regprocedure('public.flowme_tu_ask_done_mine_v1()'))) x(o) where o is not null))
 then raise exception 'HOLD another function now calls a tu_ask_ object; remove that caller first'; end if;
 tables:=(to_regclass('flowme_private.tu_ask_done_v1') is not null)::integer+(to_regclass('flowme_private.tu_ask_rate_v1') is not null)::integer;
 if present=0 and tables=0 then
  raise notice 'NOTHING_TO_ROLL_BACK';
  return;
 end if;
 if present<5 or tables<2 then
  raise exception 'HOLD partial: % of 5 functions and % of 2 tables of 20261210120000 exist; nothing dropped (check by hand what made them)',present,tables;
 end if;
 select string_agg(a.attname||':'||format_type(a.atttypid,a.atttypmod),',' order by a.attnum) into cols
  from pg_attribute a where a.attrelid=to_regclass('flowme_private.tu_ask_done_v1') and a.attnum>0 and not a.attisdropped;
 if cols is distinct from 'flow_id:text,done_at:timestamp with time zone,undo_hash:text' then
  raise exception 'HOLD tu_ask_done_v1 is not the table 20261210120000 made: %',cols;
 end if;
 select string_agg(a.attname||':'||format_type(a.atttypid,a.atttypmod),',' order by a.attnum) into cols
  from pg_attribute a where a.attrelid=to_regclass('flowme_private.tu_ask_rate_v1') and a.attnum>0 and not a.attisdropped;
 if cols is distinct from 'bucket:text,slot:timestamp with time zone,hits:integer' then
  raise exception 'HOLD tu_ask_rate_v1 is not the table 20261210120000 made: %',cols;
 end if;
 execute 'select count(*) from flowme_private.tu_ask_done_v1' into n;
 raise notice 'ASK_DONE_ROWS % (removed with the table)',n;
end;
$guard$;

drop function if exists public.flowme_tu_ask_done_mine_v1();
drop function if exists public.flowme_tu_ask_done_v1(text,text,text,text);
drop function if exists flowme_private.tu_ask_done_v1(text,text,text,text);
drop function if exists flowme_private.tu_ask_hit_v1(text,integer,interval);
drop function if exists flowme_private.tu_ask_live_v1(text);
drop table if exists flowme_private.tu_ask_rate_v1;
drop table if exists flowme_private.tu_ask_done_v1;

do $after$
begin
 if to_regclass('flowme_private.tu_ask_done_v1') is not null or to_regclass('flowme_private.tu_ask_rate_v1') is not null
  or to_regprocedure('public.flowme_tu_ask_done_v1(text,text,text,text)') is not null or to_regprocedure('public.flowme_tu_ask_done_mine_v1()') is not null
  or to_regprocedure('flowme_private.tu_ask_done_v1(text,text,text,text)') is not null then
  raise exception 'AFTER_MISMATCH rollback left an object';
 end if;
end;
$after$;

commit;
