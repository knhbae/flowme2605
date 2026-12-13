begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $guard$
declare item record; p pg_proc; sig text; total int;
begin
  if current_setting('server_version_num')::int/10000 <> 17 or
     to_regprocedure('auth.uid()') is null or to_regprocedure('flowme_private.live_session_v1()') is null or
     to_regprocedure('extensions.hmac(bytea,bytea,text)') is null or
     not has_schema_privilege('authenticated','flowme_private','usage') or not exists(
       select from pg_attribute where attrelid='flowme_private.alpha_command_signing_keys_v1'::regclass
       and attname='secret_key' and atttypid='bytea'::regtype and not attisdropped)
    then raise exception 'HOLD prerequisites'; end if;
  foreach sig in array array['tu_firstcut_v1','tu_flow_public_makers_v1'] loop
    if not exists(select from pg_class c where c.oid=to_regclass('flowme_private.'||sig)
      and c.relkind='r' and c.relrowsecurity and c.relforcerowsecurity
      and c.relowner=(select proowner from pg_proc where oid=to_regprocedure('public.flowme_tu_firstcut_v1(text,text)'))
      and not exists(select from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) x where x.grantee<>c.relowner)
      and not exists(select from pg_attribute where attrelid=c.oid and attacl is not null)
      and not exists(select from pg_policy where polrelid=c.oid)
      and not exists(select from pg_trigger where tgrelid=c.oid and not tgisinternal))
      then raise exception 'HOLD first-cut table or ACL %',sig; end if;
  end loop;
  if not exists(select from pg_constraint k join pg_attribute a on a.attrelid=k.conrelid
      where k.conrelid='flowme_private.tu_flow_public_makers_v1'::regclass and k.contype='p'
        and k.conkey=array[a.attnum] and a.attname='owner_id' and a.atttypid='uuid'::regtype)
    then raise exception 'HOLD maker primary key'; end if;
  if exists(select from pg_attribute where attrelid='flowme_private.tu_flow_public_makers_v1'::regclass
      and attname='repeat_scope' and not attisdropped)
    then raise exception 'HOLD existing repeat_scope'; end if;
  foreach sig in array array['accounts','ops','repeats','occurrences','record_notes','tasks','time_blocks','anchor_series','alarm_log'] loop
    if not exists(select from pg_class where oid=to_regclass('flowme_private.tu_'||sig||'_v1') and relrowsecurity
      and (relforcerowsecurity or sig in ('record_notes','time_blocks','anchor_series'))
      and not has_table_privilege('authenticated',oid,'select,insert,update,delete')
      and not has_table_privilege('anon',oid,'select,insert,update,delete'))
      then raise exception 'HOLD table or RLS %',sig; end if;
  end loop;
  for item in select * from (values
      ('public.flowme_tu_firstcut_v1(text,text)','4dab64c15bf47ccbb683c71f7c571895'),
      ('flowme_private.tu_keys_internal_v1(jsonb,text[],text[])','b50d2e6e883efbb35df0fa243a286336'),
      ('flowme_private.tu_text_internal_v1(jsonb,integer,integer)','1a78ac6da32a9c5a97209258cb0db2ee'),
      ('flowme_private.tu_uint_internal_v1(jsonb)','7eb52aa3ec9153d7b13df02314b53567'),
      ('flowme_private.tu_millis_internal_v1(jsonb)','285d992010252fff36273bb9644c89a1'),
      ('flowme_private.tu_date_internal_v1(jsonb)','a80a783d0f1a762f3941b266a7218817'),
      ('flowme_private.tu_record_version_v1()','da9a83e5ab8ad4a32ee20f818f1a19e1'),
      ('flowme_private.tu_occ_record_version_v1()','c1f5aaa923bdcd8e57fb0a66174c08b2'),
      ('flowme_private.tu_undo_floor_v1()','54c12eabb6ddac739e7f752ca2950fa1'),
      ('flowme_private.tu_alarm_lunar_v1(integer,integer,integer,boolean)','34a561015dceb8bbd6ba551288f1d08a'),
      ('flowme_private.tu_alarm_month_day_v1(jsonb,date)','f3c633927d4c0db053dc88a168189396'),
      ('flowme_private.tu_alarm_day_check_v1(uuid,jsonb,date,boolean)','77095afb906675c4901f420fbaa54476'),
      ('flowme_private.tu_alarm_rounds_v1(uuid,date,date)','dd42fc850d4ce1d20e708d4c0fc9857a'),
      ('flowme_private.tu_pull_v2(bigint,integer)','e2a802e19aee451b12a6b5f703aa8e11')
    ) k(fn,h) loop
    if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid=to_regprocedure(item.fn)) is distinct from item.h
      then raise exception 'HOLD dependency %',item.fn; end if;
  end loop;
  select count(*) into total from pg_proc f join pg_namespace ns on ns.oid=f.pronamespace
    where (ns.nspname='flowme_private' and f.proname='tu_repeat_scope_v1')
       or (ns.nspname='public' and f.proname in ('flowme_tu_repeat_scope_enabled_v1','flowme_tu_repeat_split_scope_v1','flowme_tu_repeat_split_scope_undo_v1'));
  if total<>0 then raise exception 'HOLD unexpected function count %',total; end if;
end
$guard$;

do $target$
begin
  if (select count(*) from flowme_private.tu_flow_public_makers_v1) <> 1
     or not exists (select from flowme_private.tu_firstcut_v1 where singleton and enabled and ai)
     or not exists (
       select from flowme_private.tu_flow_public_makers_v1 m
       join flowme_private.tu_accounts_v1 a using (owner_id)
       join auth.users u on u.id=m.owner_id
       where a.state='moved' and u.is_anonymous is false and u.deleted_at is null
         and (u.banned_until is null or u.banned_until <= now())
     ) then raise exception 'HOLD expected one active first-cut test maker'; end if;
end
$target$;
-- A maker invitation alone must not opt in this account or future invitees.
alter table flowme_private.tu_flow_public_makers_v1 add column repeat_scope boolean not null default false;

-- Never accept an owner parameter. This returns only the current user's own capability.
create function public.flowme_tu_repeat_scope_enabled_v1()
returns boolean language sql stable security definer set search_path = '' set row_security = off
as $enabled$
  select flowme_private.live_session_v1() is true and exists (
    select from flowme_private.tu_flow_public_makers_v1 m
    join flowme_private.tu_accounts_v1 a using (owner_id)
    cross join flowme_private.tu_firstcut_v1 c
    where m.owner_id=auth.uid() and m.repeat_scope and a.state='moved' and c.singleton and c.enabled
  );
$enabled$;
revoke all on function public.flowme_tu_repeat_scope_enabled_v1() from public,anon,authenticated,service_role;
grant execute on function public.flowme_tu_repeat_scope_enabled_v1() to authenticated;

-- One account lock, one receipt. The public functions pin the signed domain.
-- The normal paginated pull is the only source of rows for IndexedDB and sibling tabs.
create function flowme_private.tu_repeat_scope_v1(request_text text, proof text, undoing boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' set row_security = off
as $scope$
declare
  actor uuid := auth.uid();
  domain_name text := case when undoing then 'flowme-tu-repeat-scope-undo/1' else 'flowme-tu-repeat-scope/1' end;
  kind_name text := case when undoing then 'repeat.split.scope.undo' else 'repeat.split.scope' end;
  invalid constant jsonb := '{"ok":false,"reason":"invalid"}';
  token_pattern constant text := '^[A-Za-z0-9_-]{1,120}$';
  repeat_pattern constant text := '^repeat-[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$';
  req jsonb; op_key text; dev text; ts timestamptz; s bigint; first_seq bigint;
  acc flowme_private.tu_accounts_v1%rowtype;
  prior flowme_private.tu_ops_v1%rowtype;
  r flowme_private.tu_repeats_v1%rowtype;
  occ flowme_private.tu_occurrences_v1%rowtype;
  n flowme_private.tu_record_notes_v1%rowtype;
  item record; entry jsonb; summary jsonb; receipt jsonb := '{}';
  src text; dst text; lineage text[]; tapped date; boundary date; desired time;
  done boolean; has_record boolean; drop_time boolean; prior_ver bigint;
  rule_json jsonb; new_ends jsonb; cap int; lo int; hi int; mid int; last_day date;
  anchor date; stride int; n_occ int := 0; n_note int := 0; n_task int := 0;
  expected bigint; actual bigint; newer boolean; reason text; result_name text := 'applied';
  relinks jsonb := '[]'; anchors jsonb := '[]';
begin
  if actor is null or flowme_private.live_session_v1() is not true then
    return '{"ok":false,"reason":"unauthenticated"}';
  end if;
  if undoing is null or request_text is null or octet_length(request_text)>4096 or proof is null
     or proof !~ '^[0-9a-f]{64}$' or not exists (
       select from flowme_private.alpha_command_signing_keys_v1 k where k.id and
       encode(extensions.hmac(convert_to(actor::text||E'\n'||domain_name||E'\n'||request_text,'UTF8'),k.secret_key,'sha256'),'hex')=proof
     ) then return invalid; end if;
  begin
    req := request_text::jsonb;
    if flowme_private.tu_keys_internal_v1(req,
       array['schema','epoch','requestId','deviceId','clientAt'] ||
       case when undoing then array['undoRequestId'] else array['repeatId','newRepeatId','baseSeq','occBaseSeq','day','newTime'] end,
       array['cursor']) is not true or req->>'schema' is distinct from domain_name
       or not flowme_private.tu_uint_internal_v1(req->'epoch') or (req->>'epoch')::bigint<1
       or not flowme_private.tu_millis_internal_v1(req->'clientAt')
       or (req ? 'cursor' and not flowme_private.tu_uint_internal_v1(req->'cursor'))
       or not flowme_private.tu_text_internal_v1(req->'deviceId',1,64) or req->>'deviceId' !~ token_pattern
       or not flowme_private.tu_text_internal_v1(req->'requestId',1,120) or req->>'requestId' !~ token_pattern
       then return invalid; end if;
    dev := req->>'deviceId';
    op_key := (case when undoing then 'repeat-scope-undo:' else 'repeat-scope:' end) || (req->>'requestId');
    if undoing then
      if not flowme_private.tu_text_internal_v1(req->'undoRequestId',1,120) or req->>'undoRequestId' !~ token_pattern then return invalid; end if;
    else
      src := req->>'repeatId'; dst := req->>'newRepeatId';
      -- Migration preserves the source line ID. Only the destination must be a fresh repeat UUID.
      if not flowme_private.tu_text_internal_v1(req->'repeatId',1,160) or src !~ '[^[:space:]]'
        or dst is null or src=dst or dst !~ repeat_pattern
        or not flowme_private.tu_uint_internal_v1(req->'baseSeq') or not flowme_private.tu_uint_internal_v1(req->'occBaseSeq')
        or req->>'day' is null or not flowme_private.tu_date_internal_v1(req->'day')
        or (req->>'newTime') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then return invalid; end if;
      tapped := (req->>'day')::date; desired := (req->>'newTime')::time;
    end if;
  exception when data_exception then return invalid;
  end;
  select * into acc from flowme_private.tu_accounts_v1 where owner_id=actor for update;
  if not found or acc.state<>'moved' then return '{"ok":false,"reason":"not-enabled"}'; end if;
  if flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}'; end if;
  -- Recheck after waiting for the owner lock, before receipts, replays or any data changes.
  if public.flowme_tu_repeat_scope_enabled_v1() is not true then return '{"ok":false,"reason":"not-enabled"}'; end if;
  if acc.epoch<>(req->>'epoch')::bigint then return '{"ok":false,"reason":"epoch-mismatch"}'; end if;
  select * into prior from flowme_private.tu_ops_v1 where owner_id=actor and op_id=op_key;
  if found then
    if prior.epoch<>acc.epoch or prior.kind<>kind_name or prior.payload is distinct from req then
      return '{"ok":false,"reason":"idempotency-conflict"}';
    end if;
    return jsonb_build_object('ok',true,'value',prior.effect->'summary'||'{"replay":true}'::jsonb);
  end if;
  s := acc.seq; ts := clock_timestamp();
  if not undoing then
    <<validate_split>>
    begin
      select * into r from flowme_private.tu_repeats_v1 where owner_id=actor and id=src for update;
      if not found or r.deleted_at is not null then reason:='missing'; exit validate_split; end if;
      if r.rule->'period_only'='true'::jsonb then reason:='shape'; exit validate_split; end if;
      if r.stopped_on is not null or r.seq<>(req->>'baseSeq')::bigint or exists (
          select from flowme_private.tu_repeats_v1 where owner_id=actor and id=dst)
        then reason:='exists'; exit validate_split; end if;
      if tapped<r.start_date or tapped>coalesce((r.ends->>'date')::date,date '9999-12-31')
        then reason:='date'; exit validate_split; end if;
      with recursive family(id,prev) as (
        select r.id,r.prev_repeat_id union
        select p.id,p.prev_repeat_id from family f join flowme_private.tu_repeats_v1 p
          on p.owner_id=actor and p.id=f.prev and p.deleted_at is null
      ) select array_agg(id) into lineage from family;
      -- No arbitrary winner: a second live record for the same key needs reconciliation.
      if exists (select from flowme_private.tu_occurrences_v1 where owner_id=actor and repeat_id=any(lineage)
                 and day>=tapped and deleted_at is null group by day having count(*)>1)
         or exists (select from flowme_private.tu_record_notes_v1 where owner_id=actor and target_type='repeat'
                 and target_id=any(lineage) and day>=tapped and deleted_at is null group by day having count(*)>1)
         or exists (select from flowme_private.tu_repeats_v1 where owner_id=actor and prev_repeat_id=any(lineage)
                 and not id=any(lineage) and deleted_at is null)
        then reason:='exists'; exit validate_split; end if;
      select * into occ from flowme_private.tu_occurrences_v1 where owner_id=actor and repeat_id=any(lineage)
        and day=tapped and deleted_at is null;
      done := coalesce(occ.status='done',false);
      if not done and coalesce(occ.seq,0)<>(req->>'occBaseSeq')::bigint then reason:='exists'; exit validate_split; end if;
      rule_json := to_jsonb(r); boundary := tapped;
      if done then
        if tapped>=date '9999-12-31' then reason:='date'; exit validate_split; end if;
        boundary := tapped+1;
        -- A late completion may put the next grid years away. Jump to its anchor first.
        stride := (r.rule->>'interval')::int;
        if stride is not null and r.rule->>'from' is distinct from 'plan' then
          select coalesce(o.done_on,o.day) into anchor from flowme_private.tu_occurrences_v1 o where o.owner_id=actor
            and o.repeat_id=src and o.day>=r.start_date and o.status='done' and o.deleted_at is null order by o.day desc limit 1;
          if found then
            boundary := greatest(boundary,case r.rule->>'freq' when 'monthly' then (anchor+make_interval(months=>stride))::date
              when 'weekly' then anchor+7*stride else anchor+stride end);
          end if;
        end if;
        -- Longest supported stride is 24 months. Fifth weekdays can skip months.
        last_day := least(boundary+732, date '9999-12-31', (r.ends->>'date')::date);
        while boundary<=last_day and not flowme_private.tu_alarm_day_check_v1(actor,rule_json,boundary,false) loop
          exit when not flowme_private.tu_alarm_day_check_v1(actor,rule_json,boundary,true);
          boundary := boundary+1;
        end loop;
      end if;
      if boundary<=date '0001-01-01' or not flowme_private.tu_alarm_day_check_v1(actor,rule_json,boundary,false)
        then reason:='date'; exit validate_split; end if;
      if to_char(r."time",'HH24:MI') is not distinct from to_char(desired,'HH24:MI')
         and (occ.status is distinct from 'open' or to_char(occ."time",'HH24:MI') is not distinct from to_char(desired,'HH24:MI'))
        then result_name:='noop'; exit validate_split; end if;
      -- A completion-anchored calendar is recomputed from the rows of each repeat.
      -- Removing its anchor mid-series can resurrect old rounds and truncate the new schedule.
      if r.rule ? 'interval' and r.rule->>'from' is distinct from 'plan' and exists (
        select from flowme_private.tu_occurrences_v1 where owner_id=actor and repeat_id=any(lineage)
          and status='done' and deleted_at is null and day>=boundary
          and (repeat_id<>src or boundary<>r.start_date))
        then reason:='completion-anchor'; exit validate_split; end if;
      if (select count(*) from flowme_private.tu_repeats_v1 where owner_id=actor and deleted_at is null) +
         (select count(*) from flowme_private.tu_anchor_series_v1 a where a.owner_id=actor and a.deleted_at is null
           and not exists(select from flowme_private.tu_repeats_v1 p where p.owner_id=actor and p.id=a.projection_id and p.deleted_at is null))>=5000
        then reason:='limit'; exit validate_split; end if;
      new_ends := r.ends;
      if r.ends->>'kind'='count' and boundary>r.start_date then
        -- Find the first cap admitting this date using the actual alarm calendar, not a second calendar.
        -- Its predicate is elapsed + completed < cap. A split at start keeps the whole count.
        cap := (r.ends->>'count')::int; lo:=1; hi:=cap;
        while lo<hi loop
          mid:=lo+(hi-lo)/2;
          if flowme_private.tu_alarm_day_check_v1(actor,jsonb_set(rule_json,'{ends,count}',to_jsonb(mid)),boundary,false)
            then hi:=mid; else lo:=mid+1; end if;
        end loop;
        new_ends := jsonb_set(r.ends,'{count}',to_jsonb(cap-lo+1));
      end if;
    end validate_split;

    if reason is null and result_name='applied' then
      first_seq:=s+1;
      receipt:=jsonb_build_object('first',first_seq,'ends',r.ends,'groups',r.groups,'lineage',lineage);
      s:=s+1;
      update flowme_private.tu_repeats_v1 set ends=jsonb_build_object('kind','until','date',boundary-1),stopped_on=boundary,
        groups=jsonb_build_object('change',jsonb_build_object('s',s,'d',dev,'t',req->'clientAt')),seq=s,updated_at=ts
        where owner_id=actor and id=src;
      s:=s+1;
      insert into flowme_private.tu_repeats_v1(owner_id,id,folder_id,title,memo,"time",checklist,rule,start_date,ends,
        prev_repeat_id,notify_off,origin,ext,groups,seq,created_at,updated_at,goal,own_values)
      values(actor,dst,r.folder_id,r.title,r.memo,desired,r.checklist,r.rule,boundary,new_ends,src,r.notify_off,r.origin,r.ext,
        jsonb_build_object('change',jsonb_build_object('s',s,'d',dev,'t',req->'clientAt')),s,ts,ts,r.goal,r.own_values);

      for occ in select * from flowme_private.tu_occurrences_v1 where owner_id=actor and repeat_id=any(lineage)
        and day>=boundary and deleted_at is null order by day for update
      loop
        prior_ver:=case when (occ.ext#>>'{version,row}')::bigint=occ.seq then (occ.ext#>>'{version,s}')::bigint else occ.seq end;
        has_record:=occ.status<>'open' or occ.percent<>0 or occ.amount is not null or occ.started_at is not null
          or occ.done_kind is not null or occ.done_on is not null or occ.done_item_ids<>'[]';
        drop_time:=occ.day=tapped and not has_record and coalesce((occ.ext->>'recVer')::bigint,prior_ver)=0
          and occ.title_snapshot=r.title and nullif(occ.memo,'') is not distinct from nullif(r.memo,'')
          and (occ.ext-'version'-'recVer'-'textMarks')='{}' and not exists(select from flowme_private.tu_record_notes_v1
            where owner_id=actor and target_type='repeat' and target_id=any(lineage) and day=occ.day and deleted_at is null);
        -- Keep the source row and its logical version. The trigger respects a version naming this write.
        s:=s+1;
        update flowme_private.tu_occurrences_v1 set deleted_at=ts,updated_at=ts,seq=s,
          ext=occ.ext||jsonb_build_object('version',jsonb_build_object('s',prior_ver,'row',s))
          where owner_id=actor and repeat_id=occ.repeat_id and day=occ.day;
        if drop_time then continue; end if;
        s:=s+1; n_occ:=n_occ+1;
        if occ.status='open' and (occ.day=tapped or to_char(occ."time",'HH24:MI') is not distinct from to_char(r."time",'HH24:MI'))
          then occ."time":=desired; end if;
        occ.repeat_id:=dst; occ.seq:=s; occ.created_at:=ts; occ.updated_at:=ts;
        occ.ext:=(occ.ext-'version')||jsonb_build_object('recVer',case when has_record then s else 0 end);
        insert into flowme_private.tu_occurrences_v1 select occ.*;
      end loop;
      for item in select t.id,t.repeat_from,o.day from flowme_private.tu_occurrences_v1 o
        join flowme_private.tu_tasks_v1 t on t.owner_id=o.owner_id and t.id=o.detached_task_id
        where o.owner_id=actor and o.repeat_id=any(lineage) and o.seq between first_seq and s and o.status='detached'
          and t.deleted_at is null and t.repeat_from=jsonb_build_object('repeat_id',o.repeat_id,'day',o.day)
        order by o.day for update of t
      loop
        s:=s+1; n_task:=n_task+1; relinks:=relinks||to_jsonb(item);
        update flowme_private.tu_tasks_v1 set repeat_from=jsonb_build_object('repeat_id',dst,'day',item.day),
          seq=s,updated_at=ts where owner_id=actor and id=item.id;
      end loop;
      for n in select * from flowme_private.tu_record_notes_v1 where owner_id=actor and target_type='repeat'
        and target_id=any(lineage) and day>=boundary and deleted_at is null order by day for update
      loop
        s:=s+1; n_note:=n_note+1;
        insert into flowme_private.tu_record_notes_v1(owner_id,target_type,target_id,day,fields,version,seq,at_ms,device_id)
          values(actor,'repeat',dst,n.day,n.fields,n.version,s,n.at_ms,n.device_id);
        s:=s+1;
        update flowme_private.tu_record_notes_v1 set fields='{}',version=null,deleted_at=ts,seq=s,updated_at=ts
          where owner_id=actor and target_type='repeat' and target_id=n.target_id and day=n.day;
      end loop;
      for item in select id from flowme_private.tu_time_blocks_v1 where owner_id=actor and target_type='repeat'
        and target_id=src and day>=boundary and deleted_at is null order by id for update
      loop
        s:=s+1;
        update flowme_private.tu_time_blocks_v1 set target_id=dst,seq=s,updated_at=ts where owner_id=actor and id=item.id;
      end loop;
      for item in select id,definition,ext from flowme_private.tu_anchor_series_v1 where owner_id=actor and projection_id=src
        and deleted_at is null order by id for update
      loop
        s:=s+1; anchors:=anchors||to_jsonb(item);
        update flowme_private.tu_anchor_series_v1 set projection_id=dst,seq=s,updated_at=ts,
          definition=case when desired is null then definition-'time' else jsonb_set(definition,'{time}',req->'newTime') end,
          ext=jsonb_set(ext,'{past}',case when ext->'past' ? src then ext->'past' else coalesce(ext->'past','[]')||to_jsonb(src) end)
          where owner_id=actor and id=item.id;
      end loop;
      receipt:=receipt||jsonb_build_object('tasks',relinks,'anchors',anchors);
    end if;
    summary:=jsonb_build_object('oldRepeatId',src,'newRepeatId',case when result_name='applied' then dst end,
      'effectiveSplitDay',boundary,'dayWasDone',done,'carriedCount',n_occ,'relinkedTasksCount',n_task,'carriedNotesCount',n_note);
  else
    select * into prior from flowme_private.tu_ops_v1 where owner_id=actor and op_id='repeat-scope:'||(req->>'undoRequestId')
      and kind='repeat.split.scope' and result='applied' and device_id=dev and epoch=acc.epoch for update;
    if not found or prior.effect ? 'undoneBy' then
      reason:='undo-missing';
    else
      src:=prior.payload->>'repeatId'; dst:=prior.payload->>'newRepeatId';
      first_seq:=(prior.effect->>'first')::bigint;
      lineage:=array(select jsonb_array_elements_text(prior.effect->'lineage'))||dst;
      -- Every affected non-task row received a distinct consecutive seq under the account lock.
      -- Missing/purged rows shrink the interval. Subsequent edits and new records exceed its upper bound.
      -- Detached task edits are independent; restore only the still-matching backlink below.
      expected:=prior.seq-first_seq+1-jsonb_array_length(prior.effect->'tasks');
      select count(*) filter(where x.seq between first_seq and prior.seq),bool_or(x.seq>prior.seq)
        into actual,newer from (
          select seq from flowme_private.tu_repeats_v1 where owner_id=actor and (id=any(lineage) or prev_repeat_id=dst)
          union all select seq from flowme_private.tu_occurrences_v1 where owner_id=actor and repeat_id=any(lineage)
          union all select seq from flowme_private.tu_record_notes_v1 where owner_id=actor and target_type='repeat' and target_id=any(lineage)
          union all select seq from flowme_private.tu_time_blocks_v1 where owner_id=actor and target_type='repeat' and target_id=any(lineage)
          union all select seq from flowme_private.tu_anchor_series_v1 where owner_id=actor and projection_id=any(lineage)
        ) x;
      if prior.server_at<flowme_private.tu_undo_floor_v1() or newer or actual is distinct from expected then
        result_name:='kept-other';
      else
        s:=s+1;
        update flowme_private.tu_repeats_v1 set deleted_at=ts,seq=s,updated_at=ts where owner_id=actor and id=dst;
        for occ in select * from flowme_private.tu_occurrences_v1 where owner_id=actor and repeat_id=any(lineage)
          and seq between first_seq and prior.seq order by seq for update
        loop
          s:=s+1;
          update flowme_private.tu_occurrences_v1 set deleted_at=case when repeat_id=dst then ts end,
            ext=case when repeat_id=dst then ext else jsonb_set(ext,'{version,row}',to_jsonb(s)) end,seq=s,updated_at=ts
            where owner_id=actor and repeat_id=occ.repeat_id and day=occ.day;
        end loop;
        for entry in select jsonb_array_elements(prior.effect->'tasks') loop
          update flowme_private.tu_tasks_v1 set repeat_from=entry->'repeat_from',seq=s+1,updated_at=ts
            where owner_id=actor and id=entry->>'id' and repeat_from=jsonb_build_object('repeat_id',dst,'day',entry->'day');
          if found then s:=s+1; end if;
        end loop;
        for n in select * from flowme_private.tu_record_notes_v1 where owner_id=actor and target_type='repeat'
          and target_id=dst and deleted_at is null order by day for update
        loop
          s:=s+1;
          update flowme_private.tu_record_notes_v1 set fields=n.fields,version=n.version,deleted_at=null,seq=s,updated_at=ts
            where owner_id=actor and target_type='repeat' and target_id=any(lineage) and day=n.day and seq=n.seq+1;
          if not found then raise exception 'missing note pair'; end if;
          s:=s+1;
          update flowme_private.tu_record_notes_v1 set fields='{}',version=null,deleted_at=ts,seq=s,updated_at=ts
            where owner_id=actor and target_type='repeat' and target_id=dst and day=n.day;
        end loop;
        for item in select id from flowme_private.tu_time_blocks_v1 where owner_id=actor and target_type='repeat'
          and target_id=dst and deleted_at is null order by id for update
        loop
          s:=s+1;
          update flowme_private.tu_time_blocks_v1 set target_id=src,seq=s,updated_at=ts where owner_id=actor and id=item.id;
        end loop;
        for entry in select jsonb_array_elements(prior.effect->'anchors') loop
          s:=s+1;
          update flowme_private.tu_anchor_series_v1 set projection_id=src,definition=entry->'definition',ext=entry->'ext',
            seq=s,updated_at=ts where owner_id=actor and id=entry->>'id';
        end loop;
        s:=s+1;
        update flowme_private.tu_repeats_v1 set ends=prior.effect->'ends',stopped_on=null,groups=prior.effect->'groups',
          seq=s,updated_at=ts where owner_id=actor and id=src;
        update flowme_private.tu_ops_v1 set effect=effect||jsonb_build_object('undoneBy',op_key)
          where owner_id=actor and op_id=prior.op_id;
      end if;
    end if;
    summary:=jsonb_build_object('restoredRepeatId',src,'removedRepeatId',dst);
  end if;
  if reason is not null then
    result_name:='rejected'; summary:=jsonb_build_object('reason',reason);
  end if;
  if s<>acc.seq then
    update flowme_private.tu_accounts_v1 set seq=s,updated_at=ts where owner_id=actor;
  end if;
  summary:=summary||jsonb_build_object('result',result_name,'epoch',acc.epoch,'seq',s,'replay',false,'pullNeeded',true);
  insert into flowme_private.tu_ops_v1(owner_id,op_id,cmd_id,batch_id,epoch,seq,device_id,kind,entity_id,payload,result,effect,client_at)
    values(actor,op_key,op_key,op_key,acc.epoch,s,dev,kind_name,src,req,result_name,
      receipt||jsonb_build_object('summary',summary),to_timestamp((req->>'clientAt')::numeric/1000));
  return jsonb_build_object('ok',true,'value',summary);
end
$scope$;

create function public.flowme_tu_repeat_split_scope_v1(request_text text, proof text)
returns jsonb language sql volatile security invoker set search_path = ''
as $split$ select flowme_private.tu_repeat_scope_v1(request_text,proof,false) $split$;

create function public.flowme_tu_repeat_split_scope_undo_v1(request_text text, proof text)
returns jsonb language sql volatile security invoker set search_path = ''
as $undo$ select flowme_private.tu_repeat_scope_v1(request_text,proof,true) $undo$;

revoke all on function flowme_private.tu_repeat_scope_v1(text,text,boolean),
  public.flowme_tu_repeat_split_scope_v1(text,text),public.flowme_tu_repeat_split_scope_undo_v1(text,text)
  from public,anon,authenticated,service_role;
grant execute on function flowme_private.tu_repeat_scope_v1(text,text,boolean),
  public.flowme_tu_repeat_split_scope_v1(text,text),public.flowme_tu_repeat_split_scope_undo_v1(text,text) to authenticated;

do $guard$
declare item record; p pg_proc; sig text; total int;
begin
  if current_setting('server_version_num')::int/10000 <> 17 or
     to_regprocedure('auth.uid()') is null or to_regprocedure('flowme_private.live_session_v1()') is null or
     to_regprocedure('extensions.hmac(bytea,bytea,text)') is null or
     not has_schema_privilege('authenticated','flowme_private','usage') or not exists(
       select from pg_attribute where attrelid='flowme_private.alpha_command_signing_keys_v1'::regclass
       and attname='secret_key' and atttypid='bytea'::regtype and not attisdropped)
    then raise exception 'HOLD prerequisites'; end if;
  foreach sig in array array['tu_firstcut_v1','tu_flow_public_makers_v1'] loop
    if not exists(select from pg_class c where c.oid=to_regclass('flowme_private.'||sig)
      and c.relkind='r' and c.relrowsecurity and c.relforcerowsecurity
      and c.relowner=(select proowner from pg_proc where oid=to_regprocedure('public.flowme_tu_firstcut_v1(text,text)'))
      and not exists(select from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) x where x.grantee<>c.relowner)
      and not exists(select from pg_attribute where attrelid=c.oid and attacl is not null)
      and not exists(select from pg_policy where polrelid=c.oid)
      and not exists(select from pg_trigger where tgrelid=c.oid and not tgisinternal))
      then raise exception 'HOLD first-cut table or ACL %',sig; end if;
  end loop;
  if not exists(select from pg_constraint k join pg_attribute a on a.attrelid=k.conrelid
      where k.conrelid='flowme_private.tu_flow_public_makers_v1'::regclass and k.contype='p'
        and k.conkey=array[a.attnum] and a.attname='owner_id' and a.atttypid='uuid'::regtype)
    then raise exception 'HOLD maker primary key'; end if;
  if not exists(select from pg_attribute a join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
      where a.attrelid='flowme_private.tu_flow_public_makers_v1'::regclass and a.attname='repeat_scope'
        and a.atttypid='boolean'::regtype and a.attnotnull and not a.attisdropped
        and pg_get_expr(d.adbin,d.adrelid)='false')
    then raise exception 'HOLD repeat_scope column'; end if;
  foreach sig in array array['accounts','ops','repeats','occurrences','record_notes','tasks','time_blocks','anchor_series','alarm_log'] loop
    if not exists(select from pg_class where oid=to_regclass('flowme_private.tu_'||sig||'_v1') and relrowsecurity
      and (relforcerowsecurity or sig in ('record_notes','time_blocks','anchor_series'))
      and not has_table_privilege('authenticated',oid,'select,insert,update,delete')
      and not has_table_privilege('anon',oid,'select,insert,update,delete'))
      then raise exception 'HOLD table or RLS %',sig; end if;
  end loop;
  for item in select * from (values
      ('public.flowme_tu_firstcut_v1(text,text)','4dab64c15bf47ccbb683c71f7c571895'),
      ('flowme_private.tu_keys_internal_v1(jsonb,text[],text[])','b50d2e6e883efbb35df0fa243a286336'),
      ('flowme_private.tu_text_internal_v1(jsonb,integer,integer)','1a78ac6da32a9c5a97209258cb0db2ee'),
      ('flowme_private.tu_uint_internal_v1(jsonb)','7eb52aa3ec9153d7b13df02314b53567'),
      ('flowme_private.tu_millis_internal_v1(jsonb)','285d992010252fff36273bb9644c89a1'),
      ('flowme_private.tu_date_internal_v1(jsonb)','a80a783d0f1a762f3941b266a7218817'),
      ('flowme_private.tu_record_version_v1()','da9a83e5ab8ad4a32ee20f818f1a19e1'),
      ('flowme_private.tu_occ_record_version_v1()','c1f5aaa923bdcd8e57fb0a66174c08b2'),
      ('flowme_private.tu_undo_floor_v1()','54c12eabb6ddac739e7f752ca2950fa1'),
      ('flowme_private.tu_alarm_lunar_v1(integer,integer,integer,boolean)','34a561015dceb8bbd6ba551288f1d08a'),
      ('flowme_private.tu_alarm_month_day_v1(jsonb,date)','f3c633927d4c0db053dc88a168189396'),
      ('flowme_private.tu_alarm_day_check_v1(uuid,jsonb,date,boolean)','77095afb906675c4901f420fbaa54476'),
      ('flowme_private.tu_alarm_rounds_v1(uuid,date,date)','dd42fc850d4ce1d20e708d4c0fc9857a'),
      ('flowme_private.tu_pull_v2(bigint,integer)','e2a802e19aee451b12a6b5f703aa8e11')
    ) k(fn,h) loop
    if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid=to_regprocedure(item.fn)) is distinct from item.h
      then raise exception 'HOLD dependency %',item.fn; end if;
  end loop;
  select count(*) into total from pg_proc f join pg_namespace ns on ns.oid=f.pronamespace
    where (ns.nspname='flowme_private' and f.proname='tu_repeat_scope_v1')
       or (ns.nspname='public' and f.proname in ('flowme_tu_repeat_scope_enabled_v1','flowme_tu_repeat_split_scope_v1','flowme_tu_repeat_split_scope_undo_v1'));
  if total<>4 then raise exception 'HOLD unexpected function count %',total; end if;
  for item in select * from (values
      ('public.flowme_tu_repeat_scope_enabled_v1()','0af5e0e9f9ab0f1789ed34c431c70234'),
      ('flowme_private.tu_repeat_scope_v1(text,text,boolean)','f6f6373143e44433ebdf052be47ca490'),
      ('public.flowme_tu_repeat_split_scope_v1(text,text)','ac992f2a9ab8aa964c814ee5e545fd38'),
      ('public.flowme_tu_repeat_split_scope_undo_v1(text,text)','bb8fc81536427ea5b78d0c6bad6a38a8')
    ) k(fn,h) loop
    select * into p from pg_proc where oid=to_regprocedure(item.fn);
    if not found or md5(replace(p.prosrc,chr(13),''))<>item.h or p.prosecdef<>(item.fn like 'flowme_private.%' or item.fn='public.flowme_tu_repeat_scope_enabled_v1()')
      or p.proowner<>(select proowner from pg_proc where oid=to_regprocedure('public.flowme_tu_firstcut_v1(text,text)'))
      or p.prorettype<>(case when item.fn='public.flowme_tu_repeat_scope_enabled_v1()' then 'boolean' else 'jsonb' end)::regtype or not coalesce('search_path=""'=any(p.proconfig),false)
      or (p.prosecdef and not coalesce('row_security=off'=any(p.proconfig),false))
      or not has_function_privilege('authenticated',p.oid,'execute')
      or has_function_privilege('anon',p.oid,'execute') or has_function_privilege('service_role',p.oid,'execute')
      or exists(select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x
         where x.grantee not in (p.proowner,'authenticated'::regrole::oid) or (x.grantee<>p.proowner and x.is_grantable))
      then raise exception 'HOLD function or ACL %', item.fn; end if;
  end loop;
end
$guard$;
do $off$ begin
  if exists(select from flowme_private.tu_flow_public_makers_v1 where repeat_scope) then raise exception 'HOLD expected all off'; end if;
end $off$;
commit;
