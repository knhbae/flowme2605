-- Rollback of 20261210120000_flowme_tu_ask_done_v1 (부탁 링크 [했어요]). Removes the two tables and five functions the
-- migration made, nothing else. The presses (tu_ask_done_v1 rows: link id + time + undo hash) go with it; the guard prints how
-- many. Senders' lists then show '보냄' again. The app must have the [했어요] switch off first (runbook 8절).
-- One rule (Codex 1차 FIX 4, 2차 FIX 1·6·7): drop only the whole set exactly as the apply made it. Each of the five functions
-- and two tables is read back as a fingerprint: for a function its body, security definer, volatility, settings, result
-- type and the grants of public/anon/authenticated/service_role; for a table its columns (type, not null, default),
-- constraints (definitions, so a foreign key or check of another kind differs), indexes, row security switches, policies,
-- triggers and the same four grants. All seven must match what the apply made. Any other state is HOLD and nothing is
-- dropped: some but not all of them, a table of the same name and columns with other constraints, a function whose body or
-- grants were changed after the apply, or another function whose body names a tu_ask_ object (a new caller would break).
-- Running it again after a rollback is a no-op (NOTHING_TO_ROLL_BACK).
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $guard$
declare got text; want record; present integer:=0; n bigint;
begin
 for want in select * from (values 
   ('f','flowme_private.tu_ask_live_v1(text)','19f83e80c721f1889feab84db8115af0'),
   ('f','flowme_private.tu_ask_hit_v1(text,integer,interval)','a26f060479fb896379174b47e245c83a'),
   ('f','flowme_private.tu_ask_done_v1(text,text,text)','6b4eee91ea07df3251850d0261f3e4b4'),
   ('f','public.flowme_tu_ask_done_v1(text,text,text)','6eb2925c29268437e6327ea11a1c567f'),
   ('f','public.flowme_tu_ask_done_mine_v1()','f714e0b508c59fba2387e0c959059033'),
   ('t','flowme_private.tu_ask_done_v1','46aac2fff5aced586fe598d219dfe50d'),
   ('t','flowme_private.tu_ask_rate_v1','a58a3fb8f5993de341ff8a4212f25525')
  ) w(kind,name,fp)
 loop
  if want.kind='f' then
   if to_regprocedure(want.name) is null then continue; end if;
   got:=(select md5(concat_ws('|',md5(replace(p.prosrc,E'\r','')),p.prosecdef::text,p.provolatile::text,coalesce(p.proconfig::text,''),
    pg_get_function_result(p.oid),coalesce((select string_agg(y.x,',' order by y.x) from (select coalesce(r.rolname,'public')||':'||a.privilege_type as x
    from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a left join pg_roles r on r.oid=a.grantee
    where a.grantee=0 or r.rolname in ('anon','authenticated','service_role')) y),'')))
   from pg_proc p where p.oid=to_regprocedure(want.name));
  else
   if to_regclass(want.name) is null then continue; end if;
   got:=(select md5(concat_ws('|',c.relkind::text,c.relrowsecurity::text,c.relforcerowsecurity::text,
    (select string_agg(a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull::text||':'||coalesce(pg_get_expr(d.adbin,d.adrelid),''),',' order by a.attnum)
      from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),
    coalesce((select string_agg(k.conname||'='||pg_get_constraintdef(k.oid),',' order by k.conname) from pg_constraint k where k.conrelid=c.oid),''),
    coalesce((select string_agg(pg_get_indexdef(i.indexrelid),',' order by pg_get_indexdef(i.indexrelid)) from pg_index i where i.indrelid=c.oid),''),
    (select count(*) from pg_policy y where y.polrelid=c.oid)::text,
    coalesce((select string_agg(t.tgname,',' order by t.tgname) from pg_trigger t where t.tgrelid=c.oid and not t.tgisinternal),''),
    coalesce((select string_agg(y.x,',' order by y.x) from (select coalesce(r.rolname,'public')||':'||a.privilege_type as x
    from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a left join pg_roles r on r.oid=a.grantee
    where a.grantee=0 or r.rolname in ('anon','authenticated','service_role')) y),'')))
   from pg_class c where c.oid=to_regclass(want.name));
  end if;
  present:=present+1;
  if got is distinct from want.fp then raise exception 'HOLD % is not as the apply made it (body, grants or constraints changed): expected % got %',want.name,want.fp,got; end if;
 end loop;
 if exists(select 1 from pg_proc p join pg_namespace s on s.oid=p.pronamespace
   where s.nspname in ('public','flowme_private') and p.prosrc ~ 'tu_ask_'
     and p.oid not in (select o from (values (to_regprocedure('flowme_private.tu_ask_live_v1(text)')),
       (to_regprocedure('flowme_private.tu_ask_hit_v1(text,integer,interval)')),(to_regprocedure('flowme_private.tu_ask_done_v1(text,text,text)')),
       (to_regprocedure('public.flowme_tu_ask_done_v1(text,text,text)')),(to_regprocedure('public.flowme_tu_ask_done_mine_v1()'))) x(o) where o is not null))
 then raise exception 'HOLD another function now calls a tu_ask_ object; remove that caller first'; end if;
 if present=0 then
  raise notice 'NOTHING_TO_ROLL_BACK';
  return;
 end if;
 if present<7 then
  raise exception 'HOLD partial: % of the 7 objects (5 functions, 2 tables) of 20261210120000 exist; nothing dropped (check by hand what made them)',present;
 end if;
 execute 'select count(*) from flowme_private.tu_ask_done_v1' into n;
 raise notice 'ASK_DONE_ROWS % (removed with the table)',n;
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
  or to_regprocedure('flowme_private.tu_ask_done_v1(text,text,text)') is not null or to_regprocedure('flowme_private.tu_ask_hit_v1(text,integer,interval)') is not null
  or to_regprocedure('flowme_private.tu_ask_live_v1(text)') is not null then
  raise exception 'AFTER_MISMATCH rollback left an object';
 end if;
end;
$after$;

commit;
