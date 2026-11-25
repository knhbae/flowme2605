-- Undo 20261125160000_flowme_tu_record_revive_v1: both trigger functions get the bodies 20261124140000 wrote back, verbatim. Runs alone in the SQL Editor
-- (one transaction); run it before any rollback of 20261124140000.

begin;
set local lock_timeout='2s';

-- Stop unless both trigger functions have this change's body or the one 20261124140000 wrote (running it again is harmless).
do $base$
declare bad text;
begin
 select string_agg(e.f,', ' order by e.f) into bad from (values
  ('tu_day_record_version_v1',array['11fbc28c78e9fa8e4108e017b42f2e0e','940039fe6cabffff40b78ceba0d17f72']),
  ('tu_occ_record_version_v1',array['c1f5aaa923bdcd8e57fb0a66174c08b2','f4ed8052785abe4bd9243b605aef8ff6'])
 ) e(f,ok) where not exists(select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
   where n.nspname='flowme_private' and p.proname=e.f and pg_catalog.md5(pg_catalog.replace(p.prosrc,E'\r',''))=any(e.ok));
 if bad is not null then raise exception 'BASE_CHANGED: %',bad; end if;
 -- Both triggers of 20261124140000 are on their tables.
 select string_agg(t.name,', ' order by t.name) into bad from (values
  ('tu_day_record_version_v1','tu_day_records_v1'),('tu_occ_record_version_v1','tu_occurrences_v1')) t(name,tbl)
  where not exists(select 1 from pg_catalog.pg_trigger g join pg_catalog.pg_class c on c.oid=g.tgrelid
    join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='flowme_private' and c.relname=t.tbl and g.tgname=t.name and not g.tgisinternal);
 if bad is not null then raise exception 'BASE_CHANGED: trigger missing %',bad; end if;
end;$base$;

create or replace function flowme_private.tu_day_record_version_v1()
returns trigger language plpgsql volatile security invoker set search_path = ''
as $version$
begin
  -- r10 (Neon r6f P1): a write that puts the row back (an undo; ext.version names this very write) keeps the versions it was
  -- given, recVer as before the undone command or none (then the row reads the version the undo put back).
  if (NEW.ext#>>'{version,row}')::bigint=NEW.seq then return NEW; end if;
  if coalesce(NEW.ext ? 'recVer',false) and NEW.ext->'recVer' is distinct from OLD.ext->'recVer' then return NEW; end if;
  NEW.ext:=coalesce(NEW.ext,'{}'::jsonb)||pg_catalog.jsonb_build_object('recVer',
    case when (NEW.percent,NEW.amount,NEW.started_at,NEW.done_kind) is distinct from (OLD.percent,OLD.amount,OLD.started_at,OLD.done_kind)
      then NEW.seq else coalesce((OLD.ext->>'recVer')::bigint,
        case when (OLD.ext#>>'{version,row}')::bigint=OLD.seq then (OLD.ext#>>'{version,s}')::bigint else OLD.seq end) end);
  return NEW;
end;
$version$;

create or replace function flowme_private.tu_occ_record_version_v1()
returns trigger language plpgsql volatile security invoker set search_path = ''
as $version$
begin
  -- r10 (Neon r6f P1): a write that puts the row back (an undo; ext.version names this very write) keeps the versions it was
  -- given, recVer as before the undone command or none (then the row reads the version the undo put back).
  if (NEW.ext#>>'{version,row}')::bigint=NEW.seq then return NEW; end if;
  if coalesce(NEW.ext ? 'recVer',false) and NEW.ext->'recVer' is distinct from OLD.ext->'recVer' then return NEW; end if;
  NEW.ext:=coalesce(NEW.ext,'{}'::jsonb)||pg_catalog.jsonb_build_object('recVer',
    case when (NEW.status,NEW.percent,NEW.done_on,NEW.done_kind,NEW.amount,NEW.started_at,NEW.done_item_ids,NEW.deleted_at)
      is distinct from (OLD.status,OLD.percent,OLD.done_on,OLD.done_kind,OLD.amount,OLD.started_at,OLD.done_item_ids,OLD.deleted_at)
      then NEW.seq else coalesce((OLD.ext->>'recVer')::bigint,
        case when (OLD.ext#>>'{version,row}')::bigint=OLD.seq then (OLD.ext#>>'{version,s}')::bigint else OLD.seq end) end);
  return NEW;
end;
$version$;

commit;
