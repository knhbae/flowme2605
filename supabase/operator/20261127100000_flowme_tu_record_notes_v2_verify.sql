-- Read-only post-apply verification.
begin read only;
set local search_path=pg_catalog;
do $guard$
declare r record; got text;
begin
  for r in select * from (values
      ('tu_account_clear_v1()','f8eb3fda8df73f079826f4fed5ec1c8b','16ab22700b43120524a1592f561fef1a'),
      ('tu_operation_internal_v1(jsonb,jsonb)','2d92c2ee07a9e77495376638de31ddcd','34e363bd59aeca3ec6ac810e0d458766'),
      ('tu_page_internal_v1(bigint,bigint,integer,boolean)','42e7458fdf09d849359da99357dea9e8','8ad8f4846a787c7a38661154cba44cad'),
      ('tu_backup_document_v1()','f7ecd18cbae9292a8461f79c1494553d','56b20db4653e67ac99c58117453e9e55'),
      ('tu_migration_rows_v1(bigint)','189c5bcbbdf91d385f7cda74ac88edc6','5eb874007b60a929507dbb83c46325a2'),
      ('tu_migration_fill_v1(jsonb,jsonb,bigint)','f29bccb72289777dea11564717373c3c','7d54c21777e522d40a781831d9a49392'),
      ('tu_check_repeat_note_v2()',null::text,'a02f7ffa7acac09b2a4c647b1aed5407'),
      ('tu_prune_repeat_notes_v2()',null::text,'fe6557f7d5bdae240e9a56892aa16cf7'),
      ('tu_keep_legacy_note_v2()',null::text,'89912407f14a883e61f389c8e1cd0a10'),
      ('tu_backup_owner_fields_v2(jsonb,text,text)',null::text,'7718212341701a3f5b27f79d26b76a6c'),
      ('tu_record_values_valid_v2(jsonb)',null::text,'45e4d804a1ff9535372b3840bc93fb52'),
      ('tu_record_note_op_v2(jsonb,jsonb)',null::text,'4106e2ffbecec11dc614574ffe681890')
    ) v(signature,base_md5,applied_md5) loop
    select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p
      where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if got is distinct from r.applied_md5 then
      raise exception 'BASE_CHANGED % expected % or % got %',r.signature,r.base_md5,r.applied_md5,got;
    end if;
  end loop;
  -- Pin the full PostgreSQL definition (table, timing, events/columns, WHEN, function) and firing mode.
  for r in select * from (values
    ('tu_keep_record_note','tu_day_records_v1','BEFORE DELETE OR UPDATE OF deleted_at','FOR EACH ROW WHEN ((old.ext ? ''rec_values''::text))','tu_keep_legacy_note_v2',false),
    ('tu_keep_occurrence_note','tu_occurrences_v1','BEFORE DELETE OR UPDATE OF deleted_at','FOR EACH ROW WHEN ((old.ext ? ''rec_values''::text))','tu_keep_legacy_note_v2',false),
    ('tu_check_repeat_note','tu_record_notes_v1','BEFORE INSERT OR UPDATE OF owner_id, target_type, target_id, day','FOR EACH ROW WHEN ((new.target_type = ''repeat''::text))','tu_check_repeat_note_v2',true),
    ('tu_prune_series_notes','tu_repeats_v1','AFTER DELETE','REFERENCING OLD TABLE AS removed FOR EACH STATEMENT','tu_prune_repeat_notes_v2',true),
    ('tu_prune_occurrence_notes','tu_occurrences_v1','AFTER DELETE','REFERENCING OLD TABLE AS removed FOR EACH STATEMENT','tu_prune_repeat_notes_v2',true)
  ) v(label,relation,events,conditions,fn,added) loop
    select pg_get_triggerdef(t.oid) into got from pg_trigger t
      where t.tgrelid=to_regclass('flowme_private.'||r.relation) and t.tgname=r.label and t.tgenabled='O';
    if got is distinct from format('CREATE TRIGGER %s %s ON flowme_private.%s %s EXECUTE FUNCTION flowme_private.%s()',
        r.label,r.events,r.relation,r.conditions,r.fn) then raise exception 'BASE_CHANGED trigger %',r.label; end if;
  end loop;
end;
$guard$;
do $verify$
begin
  if not exists(select from pg_class where oid=to_regclass('flowme_private.tu_record_notes_v1') and relrowsecurity)
     or exists(select from (values ('anon'),('authenticated'),('service_role')) r(role_name)
       where has_table_privilege(r.role_name,'flowme_private.tu_record_notes_v1','select,insert,update,delete')
          or has_function_privilege(r.role_name,'flowme_private.tu_record_note_op_v2(jsonb,jsonb)','execute')
          or has_function_privilege(r.role_name,'flowme_private.tu_record_values_valid_v2(jsonb)','execute')) then
    raise exception 'NOTE_SCHEMA_OR_ACL_CHANGED';
  end if;
end;
$verify$;
rollback;
