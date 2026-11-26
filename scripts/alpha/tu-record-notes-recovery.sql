-- Run with psql in a disposable clone of the live C1 baseline with the local QA t_put/t_pull/t_backup fixtures.
\set ON_ERROR_STOP on
do $$
begin
  if inet_server_addr() is distinct from '127.0.0.1'::inet or inet_server_port() is distinct from 3117
     or current_database()<>'tu_note_recovery_test' or to_regclass('flowme_private.tu_record_notes_v1') is not null then
    raise exception 'requires a fresh local tu_note_recovery_test on 127.0.0.1:3117';
  end if;
end $$;

\ir ../../supabase/migrations/20261127100000_flowme_tu_record_notes_v2.sql
\ir ../../supabase/operator/tu-backup-restore.sql

create temporary table note_fixture as select gen_random_uuid() as owner,gen_random_uuid() as destination,
  'task-'||gen_random_uuid() as task,'op-'||gen_random_uuid() as move_id,'op-'||gen_random_uuid() as original_note,
  null::jsonb as backup,0::bigint as rollback_cursor;
insert into auth.users(id) select owner from note_fixture union all select destination from note_fixture;
insert into flowme_private.tu_accounts_v1(owner_id,state,epoch) select owner,'moved',1 from note_fixture;
create function pg_temp.submit(kind text, body jsonb) returns void language plpgsql as $$
declare f note_fixture%rowtype; answer text;
begin
  select * into strict f from note_fixture;
  answer:=public.t_put(f.owner,jsonb_build_array(jsonb_build_object('kind',kind,'id',f.task,'opId','op-'||gen_random_uuid(),
    'at',1735689600000)||body)::text,'device-note-recovery');
  if answer is distinct from 'applied' then raise exception '%: %',kind,answer;end if;
end $$;
select pg_temp.submit('task.put','{"row":{"title":"test","do_unit":"day","do_date":"2025-01-01","sort_key":"A"}}');
select pg_temp.submit('task.move',jsonb_build_object('opId',move_id)||'{"today":"2025-01-01","to":{"do_unit":"day","do_date":"2025-01-02","do_time":null},"sort_key":"B","base":999}'::jsonb) from note_fixture;
update flowme_private.tu_day_records_v1 r set ext=r.ext||'{"rec_values":{"note":"이동 전에 쓴 메모"}}' from note_fixture f where r.owner_id=f.owner;
select pg_temp.submit('note.put',jsonb_build_object('opId',original_note,'target','task','day','2025-01-02','expected',null,
  'values',jsonb_build_object('note','원문 '||owner::text||' ~flowme-tu-owner~'))) from note_fixture;
select pg_temp.submit('note.put',jsonb_build_object('target','task','day','2025-01-02','expected',original_note,
  'values',jsonb_build_object('note',owner::text))) from note_fixture;
update note_fixture set backup=public.t_backup(owner)->'value';

\ir ../../supabase/rollback/20261127100000_flowme_tu_record_notes_v2.sql
do $$
declare f note_fixture%rowtype;
begin
  select * into strict f from note_fixture;
  begin
    perform public.t_backup(f.owner);
    raise exception 'lossy backup was admitted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.t_as(f.owner);
    perform public.flowme_tu_migrate_commit_v1('{}','unused-by-denied-call');
    raise exception 'migration commit was admitted';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.destination)::text,true);
  begin
    perform pg_temp.restore_tu_backup(f.destination,f.backup);
    raise exception 'restore was admitted';
  exception when raise_exception then
    if sqlerrm not like 'record-notes-rollback%' then raise;end if;
  end;
end $$;

select pg_temp.submit('task.move',jsonb_build_object('undoOf',move_id)||'{"today":"2025-01-01","to":{"do_unit":"day","do_date":"2025-01-01","do_time":null},"sort_key":"A","base":999}'::jsonb) from note_fixture;
update flowme_private.tu_day_records_v1 r set deleted_at=now()-interval '31 days' from note_fixture f where r.owner_id=f.owner and r.deleted_at is not null;
select pg_temp.submit('trash.purge','{"id":"account"}');
update note_fixture f set rollback_cursor=a.seq from flowme_private.tu_accounts_v1 a where a.owner_id=f.owner;

\ir ../../supabase/migrations/20261127100000_flowme_tu_record_notes_v2.sql
\ir ../../supabase/operator/20261127100000_flowme_tu_record_notes_v2_verify.sql
do $$
declare f note_fixture%rowtype; restored text; previous jsonb; page jsonb;
begin
  select * into strict f from note_fixture;
  perform public.t_as(f.owner);
  page:=public.flowme_tu_pull_v1(f.rollback_cursor,500)->'value';
  perform public.t_back();
  if (page->>'purgeFloor')::bigint is null or (page->>'purgeFloor')::bigint<=f.rollback_cursor then raise exception 'client missed the full pull';end if;
  page:=public.t_pull(f.owner)#>'{value,rows,recordNotes}';
  if not exists(select from jsonb_array_elements(page) n where n#>>'{fields,note}'='이동 전에 쓴 메모') then raise exception 'lost legacy note';end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.destination)::text,true);
  perform pg_temp.restore_tu_backup(f.destination,f.backup);
  select fields->>'note' into strict restored from flowme_private.tu_record_notes_v1 where owner_id=f.destination;
  select effect into strict previous from flowme_private.tu_ops_v1 where owner_id=f.destination and kind='note.put' and op_id<>f.original_note;
  if restored is distinct from f.owner::text or strpos(previous::text,'원문 '||f.owner::text||' ~flowme-tu-owner~')=0 then
    raise exception 'restored note or undo receipt was rewritten';
  end if;
end $$;
