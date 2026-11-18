-- Stage 3 corrections. Reuses the existing owner-locked write and all existing grants.
begin;

create or replace function flowme_private.tu_page_internal_v1(cursor_seq bigint, hi bigint, max_rows int, for_apply boolean)
returns jsonb language plpgsql stable security invoker set search_path = ''
as $page$
declare
  actor uuid := auth.uid();
  cutoff bigint;
  next_seq bigint;
  rows_value jsonb;
  conflicts_value jsonb;
begin
  -- STABLE gives all of these reads the caller's one statement snapshot.
  select s.seq into cutoff from (
    select t.seq from flowme_private.tu_tasks_v1 t where t.owner_id = actor and t.seq > cursor_seq and t.seq <= hi
    union all
    select f.seq from flowme_private.tu_folders_v1 f where f.owner_id = actor and f.seq > cursor_seq and f.seq <= hi
    union all
    select r.seq from flowme_private.tu_day_records_v1 r where r.owner_id = actor and r.seq > cursor_seq and r.seq <= hi

    union all select t.seq from flowme_private.tu_repeats_v1 t where t.owner_id=actor and t.seq>cursor_seq and t.seq<=hi
    union all select t.seq from flowme_private.tu_occurrences_v1 t where t.owner_id=actor and t.seq>cursor_seq and t.seq<=hi
    union all select t.seq from flowme_private.tu_day_memos_v1 t where t.owner_id=actor and t.seq>cursor_seq and t.seq<=hi
    union all select a.settings_seq from flowme_private.tu_accounts_v1 a where a.owner_id=actor and a.settings_seq>cursor_seq and a.settings_seq<=hi
  ) s order by s.seq offset (case when for_apply then max_rows else max_rows - 1 end) limit 1;
  next_seq := coalesce(cutoff, hi);
  if not for_apply or (cutoff is null and not exists(select 1 from flowme_private.tu_accounts_v1 a where a.owner_id=actor and a.purge_floor>cursor_seq)) then
    select pg_catalog.jsonb_build_object(
      'tasks', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) - 'owner_id' order by t.seq, t.id collate pg_catalog."C")
        from flowme_private.tu_tasks_v1 t where t.owner_id = actor and t.seq > cursor_seq and t.seq <= next_seq), '[]'::jsonb),
      'folders', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(f) - 'owner_id' order by f.seq, f.id collate pg_catalog."C")
        from flowme_private.tu_folders_v1 f where f.owner_id = actor and f.seq > cursor_seq and f.seq <= next_seq), '[]'::jsonb),
      'dayRecords', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) - 'owner_id' order by r.seq, r.task_id collate pg_catalog."C", r.day)
        from flowme_private.tu_day_records_v1 r where r.owner_id = actor and r.seq > cursor_seq and r.seq <= next_seq), '[]'::jsonb)
,
      'repeats', coalesce((select jsonb_agg(to_jsonb(x)-'owner_id' order by x.seq) from flowme_private.tu_repeats_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
      'occurrences', coalesce((select jsonb_agg(to_jsonb(x)-'owner_id' order by x.seq) from flowme_private.tu_occurrences_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
      'dayMemos', coalesce((select jsonb_agg(to_jsonb(x)-'owner_id' order by x.seq) from flowme_private.tu_day_memos_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
      'preferences',coalesce((select jsonb_agg(jsonb_build_object('id','account','seq',a.settings_seq,'updated_at',a.settings_at,'settings',a.settings)) from flowme_private.tu_accounts_v1 a where a.owner_id=actor and a.settings_seq>cursor_seq and a.settings_seq<=next_seq),'[]'::jsonb)
    ) into rows_value;
    -- Keep v1/v2 rows byte-shape compatible until this account actually uses an added row family.
    rows_value:=rows_value-array(select member.name from pg_catalog.jsonb_each(rows_value) as member(name,val)
      where member.name in ('repeats','occurrences','dayMemos','preferences') and member.val='[]'::jsonb);
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) - 'owner_id' order by c.seq, c.id collate pg_catalog."C"), '[]'::jsonb)
    into conflicts_value from flowme_private.tu_conflicts_v1 c where c.owner_id = actor and c.resolved_at is null;
  return pg_catalog.jsonb_build_object('rows', rows_value, 'next', next_seq, 'conflicts', conflicts_value);
end;
$page$;

create or replace function flowme_private.tu_dispatch_stage3(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $body$
declare
  actor uuid:=auth.uid(); cmd text:=op->>'kind'; rid text:=op->>'id'; n bigint:=(mark->>'s')::bigint; device text:=mark->>'d';
  required text[]:=array['opId','kind','id','at']; k text; key_id text:=rid; target date; now_day date;
  draft jsonb:=op->'row'; patch jsonb:=op->'value'; old jsonb; fresh jsonb; template jsonb; item jsonb; field text; note text;
  stamp jsonb:=jsonb_build_object('seq',n,'updated_at',now()); entity jsonb; repeat_defaults jsonb;
  entries jsonb:='[]'; entry jsonb; effect jsonb:='[]'; rec flowme_private.tu_ops_v1%rowtype; curr jsonb; back jsonb;
  checklist jsonb; saved jsonb; previous jsonb; path_key text[]; ids jsonb; folder text; linked jsonb; touched_task boolean:=false; text_marks jsonb; text_field text; prior_mark jsonb; incoming_fields integer;
begin
  case cmd
    when 'repeat.put','memo.put' then required:=required||array['row'];
    when 'repeat.split' then required:=required||array['row','base','day','newId'];
    when 'repeat.stop' then required:=required||array['base','day'];
    when 'repeat.delete','memo.delete' then required:=required||array['base','deleteBatch'];
    when 'occ.put' then required:=required||array['base','day','value'];
    when 'memo.set','settings.set' then required:=required||array['base','value'];
    when 'stage3.undo' then required:=required||array['undoOf'];
    when 'repeat.restore','memo.restore','trash.purge' then null;
    else raise exception using errcode='TU001',message='shape';
  end case;
  if not flowme_private.tu_keys_internal_v1(op,required) or not flowme_private.tu_millis_internal_v1(op->'at')
    or not flowme_private.tu_text_internal_v1(op->'id',1,160)
    or (op ? 'base' and not flowme_private.tu_uint_internal_v1(op->'base'))
    or (op ? 'day' and (op->>'day' is null or not flowme_private.tu_date_internal_v1(op->'day')))
    or (op ? 'deleteBatch' and not flowme_private.tu_text_internal_v1(op->'deleteBatch',1,160))
    or (op ? 'undoOf' and not flowme_private.tu_text_internal_v1(op->'undoOf',1,160))
    or (op ? 'value' and (jsonb_typeof(patch)<>'object' or patch='{}'::jsonb)) then
    raise exception using errcode='TU001',message='shape'; end if;
  if cmd in ('settings.set','trash.purge') and rid<>'account' then raise exception using errcode='TU001',message='id'; end if;
  if cmd='trash.purge' then return flowme_private.tu_purge_stage3(n); end if;
  if cmd='stage3.undo' then
    select p.* into rec from flowme_private.tu_ops_v1 p where p.owner_id=actor and p.op_id=op->>'undoOf' and p.entity_id=rid and p.device_id=device
      and p.result='applied' and p.effect ? 'stage3' and not(p.effect ? 'undone_by')
      and p.epoch=(select a.epoch from flowme_private.tu_accounts_v1 a where a.owner_id=actor);
    if not found then raise exception using errcode='TU001',message='undo-missing'; end if;
    for entry in select e from jsonb_array_elements(rec.effect->'stage3') e loop
      curr:=flowme_private.tu_read_stage3(entry->>'kind',entry->>'key');previous:=entry->'before';saved:=entry->'after';back:=curr;
      if curr is null then raise exception using errcode='TU001',message='undo-missing';end if;
      if entry->>'kind'='preferences' then
        for path_key in
          select array['settings',property_name.name] from jsonb_object_keys((saved->'settings')||coalesce(previous->'settings','{}')) as property_name(name) where property_name.name<>'notifications'
          union all select array['settings','notifications',property_name.name] from jsonb_object_keys(coalesce(saved#>'{settings,notifications}','{}')||coalesce(previous#>'{settings,notifications}','{}')) as property_name(name)
        loop
          if previous#>path_key is distinct from saved#>path_key then
            if curr#>path_key is distinct from saved#>path_key then return '{"result":"kept-other"}';end if;
            if previous#>path_key is null then back:=back#-path_key;
            else back:=jsonb_set(back,path_key,previous#>path_key,true);end if;
          end if;
        end loop;
        if back#>'{settings,notifications}'='{}'::jsonb and previous#>'{settings,notifications}' is null then back:=back#-'{settings,notifications}';end if;
        entries:=entries||jsonb_build_array(jsonb_build_object('kind','preferences','key','account','row',back));
        continue;
      end if;
      for field in select jsonb_object_keys(saved-array['seq','created_at','updated_at','groups','device_id','at_ms']) loop
        if previous='null'::jsonb or previous->field is distinct from saved->field then
          if curr->field is distinct from saved->field then return '{"result":"kept-other"}';end if;
          if previous<>'null'::jsonb then back:=jsonb_set(back,array[field],coalesce(previous->field,'null'));end if;
        end if;
      end loop;
      if previous='null'::jsonb then back:=back||jsonb_build_object('deleted_at',now()); end if;
      if back ? 'groups' then back:=back||jsonb_build_object('groups',jsonb_build_object('change',mark));end if;
      entries:=entries||jsonb_build_array(jsonb_build_object('kind',entry->>'kind','key',entry->>'key','row',back));
    end loop;
  else
    k:=case when cmd like 'repeat.%' then 'repeat' when cmd like 'memo.%' then 'dayMemo' when cmd='occ.put' then 'occurrence' else 'preferences' end;
    target:=(op->>'day')::date;
    if k='occurrence' then key_id:=rid||'|'||(op->>'day');end if;
    old:=flowme_private.tu_read_stage3(k,key_id);
    if cmd in ('repeat.put','memo.put') and old is not null then raise exception using errcode='TU001',message='exists';end if;
    if cmd not in ('repeat.put','memo.put','occ.put','settings.set') and old is null then raise exception using errcode='TU001',message='missing';end if;
    if (cmd in ('repeat.restore','memo.restore') and old->>'deleted_at' is null)
       or (cmd in ('repeat.delete','memo.delete') and old->>'deleted_at' is not null) then return '{"result":"noop"}';end if;
    if cmd='memo.set' and old->>'deleted_at' is null and old @> patch then return '{"result":"noop"}';end if;
    if k in ('repeat','dayMemo') and op ? 'base' and (old->>'seq')::bigint>(op->>'base')::bigint and old#>>'{groups,change,d}'<>device then
      raise exception using errcode='TU001',message='exists';end if;
    entity:=jsonb_build_object('created_at',now(),'updated_at',now(),'seq',n,'deleted_at',null,'delete_batch',null,'origin',null,'ext','{}'::jsonb,
      'groups',jsonb_build_object('change',mark));
    repeat_defaults:=entity||jsonb_build_object('memo',null,'folder_id',null,'time',null,'checklist','[]'::jsonb,'notify_off',false,'stopped_on',null,'prev_repeat_id',null);
    if cmd in ('repeat.put','repeat.split','memo.put') and
      (case when cmd='repeat.split' then op->>'newId' else rid end) !~ (case when k='repeat' then '^repeat-' else '^memo-' end || '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
      raise exception using errcode='TU001',message='id';end if;
    if cmd in ('repeat.put','repeat.split') and flowme_private.tu_repeat_valid_stage3(draft) is not true then raise exception using errcode='TU001',message='shape';end if;
    folder:=coalesce(draft->>'folder_id',patch->>'folder_id');
    if folder is not null and not exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=folder and f.deleted_at is null) then
      raise exception using errcode='TU001',message='folder-missing';end if;
    case cmd
      when 'repeat.put' then fresh:=repeat_defaults||draft||jsonb_build_object('id',rid);
      when 'repeat.delete','memo.delete' then fresh:=old||jsonb_build_object('deleted_at',now(),'delete_batch',op->>'deleteBatch');
      when 'repeat.restore','memo.restore' then
        fresh:=old||jsonb_build_object('deleted_at',null,'delete_batch',null);
        if old->>'folder_id' is not null and not exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=old->>'folder_id' and f.deleted_at is null) then
          fresh:=fresh||jsonb_build_object('folder_id',null);end if;
      when 'repeat.stop','repeat.split' then
        if old->>'deleted_at' is not null or target<(old->>'start_date')::date then raise exception using errcode='TU001',message='date';end if;
        if cmd='repeat.stop' then
          if (old->>'stopped_on')::date<=target then return '{"result":"noop"}';end if;
          fresh:=old||jsonb_build_object('stopped_on',target);
        else
          if flowme_private.tu_read_stage3(k,op->>'newId') is not null then raise exception using errcode='TU001',message='exists';end if;
          if flowme_private.tu_matches_stage3(old,target) is not true or (draft->>'start_date')::date<target then raise exception using errcode='TU001',message='date';end if;
          fresh:=old||jsonb_build_object('ends',jsonb_build_object('kind','until','date',target-1),'stopped_on',target);
          entries:=jsonb_build_array(jsonb_build_object('kind',k,'key',op->>'newId','row',repeat_defaults||draft||jsonb_build_object('id',op->>'newId','prev_repeat_id',rid)));
        end if;
      when 'memo.put','memo.set' then
        saved:=case when cmd='memo.put' then draft else patch end;
        if not flowme_private.tu_keys_internal_v1(saved,case when cmd='memo.put' then array['day','body'] else '{}'::text[] end,array['day','body','folder_id','sort_key'])
          or saved ? 'body' and not flowme_private.tu_text_internal_v1(saved->'body',0,20000)
          or saved ? 'day' and saved->>'day' is not null and not flowme_private.tu_date_internal_v1(saved->'day')
          or saved ? 'sort_key' and not flowme_private.tu_text_internal_v1(saved->'sort_key',1,200) then raise exception using errcode='TU001',message='shape';end if;
        fresh:=coalesce(old,entity||jsonb_build_object('id',rid,'folder_id',null,'sort_key','K'))||saved||jsonb_build_object('deleted_at',null,'delete_batch',null);
        if fresh->>'folder_id' is not null and not exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=fresh->>'folder_id' and f.deleted_at is null) then fresh:=fresh||jsonb_build_object('folder_id',null);end if;
      when 'settings.set' then
        if not flowme_private.tu_keys_internal_v1(patch,'{}',array['displayName','notifications'])
          or patch ? 'displayName' and (not flowme_private.tu_text_internal_v1(patch->'displayName',0,100) or patch->>'displayName' ~ '[\r\n]') then
          raise exception using errcode='TU001',message='shape';end if;
        saved:=(old->'settings')||patch;
        if patch ? 'notifications' then
          item:=patch->'notifications';
          if item='{}'::jsonb or not flowme_private.tu_keys_internal_v1(item,'{}',array['morning','timed','evening','quiet','morningTime','eveningTime','quietFrom','quietTo','leadMinutes']) then raise exception using errcode='TU001',message='shape';end if;
          for field in select jsonb_object_keys(item) loop
            if field in ('morning','timed','evening','quiet') and jsonb_typeof(item->field)<>'boolean'
              or field in ('morningTime','eveningTime','quietFrom','quietTo') and coalesce(item->>field,'') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
              or field='leadMinutes' and (not flowme_private.tu_uint_internal_v1(item->field) or (item->>field)::numeric>1440) then raise exception using errcode='TU001',message='shape';end if;
          end loop;
          saved:=jsonb_set(saved,'{notifications}',coalesce(old#>'{settings,notifications}','{}')||item);
        end if;
        if saved=old->'settings' then return '{"result":"noop"}';end if;
        fresh:=old||jsonb_build_object('settings',saved);
      when 'occ.put' then
        template:=flowme_private.tu_read_stage3('repeat',rid);
        if template is null and old is null then raise exception using errcode='TU001',message='missing';end if;
        if (old is null or old->>'deleted_at' is not null) and flowme_private.tu_matches_stage3(template,target) is not true then raise exception using errcode='TU001',message='date';end if;
        if not flowme_private.tu_keys_internal_v1(patch,'{}',array['status','percent','memo','time','title_snapshot','done_on','done_item_ids','detached_task_id','item'])
          or patch ? 'status' and coalesce(patch->>'status','') not in ('open','done','skipped','detached')
          or patch ? 'percent' and (not flowme_private.tu_uint_internal_v1(patch->'percent') or (patch->>'percent')::numeric>100)
          or patch ? 'done_on' and patch->>'done_on' is not null and not flowme_private.tu_date_internal_v1(patch->'done_on')
          or patch ? 'memo' and patch->>'memo' is not null and not flowme_private.tu_text_internal_v1(patch->'memo',0,20000)
          or patch ? 'time' and patch->>'time' is not null and patch->>'time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,6})?)?$'
          or patch ? 'title_snapshot' and (not flowme_private.tu_text_internal_v1(patch->'title_snapshot',1,2000) or patch->>'title_snapshot' ~ '[\r\n]')
          or (patch ? 'item' and patch ? 'done_item_ids') then raise exception using errcode='TU001',message='shape';end if;
        checklist:=coalesce(template->'checklist','[]');
        -- Current clients send their device-local completion day. Seoul is the fallback for older commands.
        now_day:=(to_timestamp((mark->>'t')::double precision/1000) at time zone 'Asia/Seoul')::date;
        fresh:=jsonb_build_object('repeat_id',rid,'day',target,'created_at',now(),'status','open','percent',0,'time',template->'time',
          'title_snapshot',template->'title','done_item_ids','[]'::jsonb,'detached_task_id',null,'memo',template->'memo','ext','{}'::jsonb);
        if old->>'deleted_at' is null then fresh:=fresh||coalesce(old,'{}');end if;
        if old is not null and old->>'deleted_at' is null then
          if jsonb_typeof(old#>'{ext,textMarks}')='object' then text_marks:=old#>'{ext,textMarks}';
          else
            prior_mark:=jsonb_build_object('s',old->'seq','d',old->'device_id');
            text_marks:=jsonb_build_object('title_snapshot',prior_mark,'memo',prior_mark);
          end if;
        else text_marks:='{}'::jsonb;end if;
        incoming_fields:=0;
        foreach text_field in array array['title_snapshot','memo'] loop
          if patch ? text_field then
            incoming_fields:=incoming_fields+1;
            if fresh->text_field is distinct from patch->text_field then
              prior_mark:=text_marks->text_field;
              if (prior_mark->>'s')::bigint>(op->>'base')::bigint and prior_mark->>'d'<>device then
                raise exception using errcode='TU001',message='exists';end if;
              text_marks:=jsonb_set(text_marks,array[text_field],jsonb_build_object('s',mark->'s','d',device),true);
            end if;
          end if;
        end loop;
        if old->>'deleted_at' is null and old->>'device_id'<>device and (old->>'seq')::bigint>(op->>'base')::bigint
          and (old->>'at_ms')::bigint>(mark->>'t')::bigint and not(patch ? 'item') then
          if incoming_fields=0 then return '{"result":"kept-other"}';end if;
          if exists(select 1 from jsonb_object_keys(patch) as property_name(name)
            where property_name.name not in ('memo','title_snapshot')) then raise exception using errcode='TU001',message='exists'; end if;
        end if;
        fresh:=fresh||jsonb_build_object('ext',coalesce(fresh->'ext','{}'::jsonb)||jsonb_build_object('textMarks',text_marks));
        fresh:=fresh||(patch-'item')||jsonb_build_object('at_ms',(mark->>'t')::bigint,'device_id',device,'deleted_at',null);
        if old->>'deleted_at' is null and old->>'status'='detached' and patch->>'detached_task_id' is not null
          and old->>'detached_task_id' is distinct from patch->>'detached_task_id' then raise exception using errcode='TU001',message='exists';end if;
        if patch ? 'done_item_ids' then
          ids:=patch->'done_item_ids';
          if jsonb_typeof(ids)<>'array' or jsonb_array_length(ids)>500 or (select count(distinct x) from jsonb_array_elements(ids)x)<>jsonb_array_length(ids)
            or exists(select 1 from jsonb_array_elements(ids)x where not flowme_private.tu_text_internal_v1(x,1,160)
              or template is not null and not exists(select 1 from jsonb_array_elements(checklist)c where c->'id'=x)) then raise exception using errcode='TU001',message='shape';end if;
        end if;
        if patch ? 'item' then
          item:=patch->'item';
          if not flowme_private.tu_keys_internal_v1(item,array['id','done']) or jsonb_typeof(item->'done')<>'boolean'
            or not exists(select 1 from jsonb_array_elements(checklist)c where c->'id'=item->'id') then raise exception using errcode='TU001',message='shape';end if;
          ids:=fresh->'done_item_ids';
          if item->'done'='true'::jsonb then
            if not ids @> jsonb_build_array(item->'id') then ids:=ids||jsonb_build_array(item->'id');end if;
          else ids:=ids-(item->>'id');end if;
          fresh:=fresh||jsonb_build_object('done_item_ids',ids,'percent',round(100.0*jsonb_array_length(ids)/jsonb_array_length(checklist)),
            'status',case when jsonb_array_length(ids)=jsonb_array_length(checklist) then 'done' else 'open' end);
        end if;
        if fresh->>'status'='done' then fresh:=fresh||jsonb_build_object('percent',100,'done_on',coalesce(patch->>'done_on',old->>'done_on',now_day::text));
        else fresh:=fresh||jsonb_build_object('done_on',null);
          if patch->>'status'='open' and not(patch ? 'percent') and old->>'status'='done' and not(patch ? 'item') then fresh:=fresh||'{"percent":0}'::jsonb;end if;
        end if;
        if (fresh->>'status'='detached')<>(fresh->>'detached_task_id' is not null) then raise exception using errcode='TU001',message='shape';end if;
        if fresh->>'detached_task_id' is not null then
          linked:=jsonb_build_object('repeat_id',rid,'day',target);
          update flowme_private.tu_tasks_v1 t set repeat_from=linked,updated_at=now(),seq=n where t.owner_id=actor and t.id=fresh->>'detached_task_id' and t.deleted_at is null and (t.repeat_from is null or t.repeat_from=linked);
          if not found then raise exception using errcode='TU001',message='missing';end if;touched_task:=true;n:=n+1;
        end if;
    end case;
    if fresh ? 'groups' then fresh:=fresh||jsonb_build_object('groups',jsonb_build_object('change',mark));end if;
    entries:=jsonb_build_array(jsonb_build_object('kind',k,'key',key_id,'row',fresh))||entries;
  end if;
  for entry in select e from jsonb_array_elements(entries)e loop
    old:=flowme_private.tu_read_stage3(entry->>'kind',entry->>'key');
    perform flowme_private.tu_write_stage3(entry->>'kind',(entry->'row')||stamp||jsonb_build_object('seq',n));
    effect:=effect||jsonb_build_array(jsonb_build_object('kind',entry->>'kind','key',entry->>'key','before',old,
      'after',flowme_private.tu_read_stage3(entry->>'kind',entry->>'key')));
    n:=n+1;
  end loop;
  if cmd='stage3.undo' then
    update flowme_private.tu_ops_v1 p set effect=p.effect||jsonb_build_object('undone_by',op->>'opId') where p.owner_id=actor and p.op_id=op->>'undoOf';
    return jsonb_build_object('result','applied','high',n-1);
  end if;
  return jsonb_build_object('result','applied','high',n-1,'effect',jsonb_build_object('stage3',effect));
exception when data_exception or check_violation or not_null_violation then raise exception using errcode='TU001',message='shape';
end;
$body$;

commit;
