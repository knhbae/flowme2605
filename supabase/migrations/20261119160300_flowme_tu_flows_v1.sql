-- Stage 6. The publishable read remains inaccessible to anon until separate approval.
begin;
set local lock_timeout='2s';
create table flowme_private.tu_flows_v1 (
 owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade,
 id text not null check(id ~ '^flow-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
 source_folder_id text not null,current_version_id text,archived boolean not null default false,derived_from jsonb,
 seq bigint not null,created_at timestamptz not null,updated_at timestamptz not null,
 primary key(owner_id,id), unique(id)
);
create table flowme_private.tu_flow_versions_v1 (
 owner_id uuid not null, flow_id text not null,id text not null check(id ~ '^fver-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
 number integer not null check(number>0),status text not null check(status in ('draft','published')),
 title text not null,summary text not null,anchor jsonb not null,steps jsonb not null,source jsonb not null,author_label text not null,ext jsonb not null,
 seq bigint not null,created_at timestamptz not null,published_at timestamptz,
 primary key(owner_id,id), unique(flow_id,number),unique(owner_id,flow_id,id),
 foreign key(owner_id,flow_id) references flowme_private.tu_flows_v1(owner_id,id) on delete cascade,
 check ((status='published')=(published_at is not null)),check(jsonb_typeof(steps)='array' and jsonb_array_length(steps)<=500)
);
create unique index tu_flow_one_draft_v1 on flowme_private.tu_flow_versions_v1(owner_id,flow_id) where status='draft';
alter table flowme_private.tu_flows_v1 add constraint tu_flow_current_version_v1 foreign key(owner_id,id,current_version_id)
 references flowme_private.tu_flow_versions_v1(owner_id,flow_id,id) deferrable initially deferred;
alter table flowme_private.tu_flows_v1 enable row level security;
alter table flowme_private.tu_flows_v1 force row level security;
alter table flowme_private.tu_flow_versions_v1 enable row level security;
alter table flowme_private.tu_flow_versions_v1 force row level security;
revoke all on table flowme_private.tu_flows_v1,flowme_private.tu_flow_versions_v1 from public,anon,authenticated,service_role;

create function flowme_private.tu_flow_immutable_v1() returns trigger language plpgsql security invoker set search_path=''
as $fn$ begin
  if old.status='published' and exists(select 1 from flowme_private.tu_accounts_v1 a where a.owner_id=old.owner_id) then
    raise exception using errcode='23514',message='immutable-version';
  end if;
  if tg_op='DELETE' then return old;end if;return new;
end;$fn$;
revoke all on function flowme_private.tu_flow_immutable_v1() from public,anon,authenticated,service_role;
create trigger tu_flow_immutable_v1 before delete or update on flowme_private.tu_flow_versions_v1 for each row execute function flowme_private.tu_flow_immutable_v1();

-- An explicit projection applies equally to the source read of an authenticated importer and anonymous SSR.
create function flowme_private.tu_flow_project_v1(source_flow text,source_version text)
returns jsonb language sql stable security invoker set search_path=''
as $pub$
 select jsonb_build_object('flowId',h.id,'versionId',v.id,'number',v.number,'publishedAt',v.published_at,
   'title',v.title,'summary',v.summary,'anchor',v.anchor,'authorLabel',v.author_label,
   'source',jsonb_build_object('kind',v.source->>'kind','label',v.source->>'label','url',v.source->>'url'),
   'steps',coalesce((select jsonb_agg(jsonb_build_object('id',j.s->>'id','title',j.s->>'title','description',j.s->>'description',
    'completion',j.s->>'completion','sourceUrl',j.s->>'sourceUrl','caution',j.s->>'caution',
    'when',jsonb_build_object('unit',j.s#>>'{when,unit}','offset',j.s#>'{when,offset}'),'time',j.s->>'time','dueOffset',j.s->'dueOffset',
    'subchecks',coalesce((select jsonb_agg(jsonb_build_object('id',c.x->>'id','title',c.x->>'title') order by c.n)
      from jsonb_array_elements(j.s->'subchecks') with ordinality c(x,n)),'[]'::jsonb),
    'repeat',case when jsonb_typeof(j.s->'repeat')='object' then jsonb_build_object('count',j.s#>'{repeat,count}','untilOffset',j.s#>'{repeat,untilOffset}',
      'rule',(select jsonb_object_agg(k.key,case when k.key='nth' then jsonb_build_object('week',k.value->'week','weekday',k.value->'weekday') else k.value end)
        from jsonb_each(j.s#>'{repeat,rule}') k where k.key in ('freq','interval','weekdays','month_day','nth','month','period_only'))) end
    ) order by j.n) from jsonb_array_elements(v.steps) with ordinality j(s,n)),'[]'::jsonb))
 from flowme_private.tu_flows_v1 h join flowme_private.tu_flow_versions_v1 v on v.owner_id=h.owner_id and v.flow_id=h.id
 where h.id=source_flow and not h.archived and v.status='published' and v.id=h.current_version_id
   and (source_version is null or source_version=v.id);
$pub$;
revoke all on function flowme_private.tu_flow_project_v1(text,text) from public,anon,authenticated,service_role;
create function flowme_private.tu_flow_public_v1(flow_id text,version_id text) returns jsonb language sql stable security definer set search_path='' set row_security=off
as $pub$ select flowme_private.tu_flow_project_v1(flow_id,version_id);$pub$;
create function public.flowme_tu_flow_public_v1(flow_id text,version_id text default null) returns jsonb language sql stable security invoker set search_path=''
as $pub$ select flowme_private.tu_flow_public_v1(flow_id,version_id);$pub$;
revoke all on function flowme_private.tu_flow_public_v1(text,text),public.flowme_tu_flow_public_v1(text,text) from public,anon,authenticated,service_role;

create function flowme_private.tu_flow_read_v1(request_key text,source_flow text,source_version text)
returns jsonb language plpgsql stable security definer set search_path='' set row_security=off
as $read$
declare actor uuid:=auth.uid(); account_row flowme_private.tu_accounts_v1%rowtype; snapshot jsonb;receipt jsonb;
begin
 if actor is null or flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
 select a.* into account_row from flowme_private.tu_accounts_v1 a where a.owner_id=actor;
 select jsonb_build_object('state',coalesce(account_row.state,'legacy'),'epoch',coalesce(account_row.epoch,0),'cursor',coalesce(account_row.seq,0),
  'heads',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_flows_v1 r where r.owner_id=actor),'[]'::jsonb),
  'versions',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_flow_versions_v1 r where r.owner_id=actor),'[]'::jsonb),
  'imports',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_flow_imports_v1 r where r.owner_id=actor and jsonb_typeof(r.flow_ref->'flow')='object'),'[]'::jsonb),
  'repeatableFlows',coalesce((select jsonb_agg(h.id) from flowme_private.tu_flows_v1 h where not h.archived and h.current_version_id is not null
    and exists(select 1 from flowme_private.tu_flow_imports_v1 r where r.owner_id=actor and r.flow_ref#>>'{flow,flowId}'=h.id)),'[]'::jsonb),
  'folders',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_folders_v1 r where r.owner_id=actor),'[]'::jsonb),
  'tasks',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_tasks_v1 r where r.owner_id=actor),'[]'::jsonb),
  'repeats',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_repeats_v1 r where r.owner_id=actor),'[]'::jsonb),
  'occurrences',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_occurrences_v1 r where r.owner_id=actor),'[]'::jsonb),
  'dayMemos',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_day_memos_v1 r where r.owner_id=actor),'[]'::jsonb),
  'dayRecords',coalesce((select jsonb_agg(to_jsonb(r)-'owner_id' order by r.seq) from flowme_private.tu_day_records_v1 r where r.owner_id=actor),'[]'::jsonb)) into snapshot;
 select jsonb_build_object('hash',o.payload->>'hash','outcome',o.effect) into receipt from flowme_private.tu_ops_v1 o
  where o.owner_id=actor and o.epoch=account_row.epoch and o.op_id='flow-action-'||request_key and o.device_id='flow';
 if flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
 return jsonb_build_object('ok',true,'subject',actor,'snapshot',snapshot,'receipt',receipt,
  'published',case when account_row.state='moved' then flowme_private.tu_flow_project_v1(source_flow,source_version) end);
end;$read$;
create function public.flowme_tu_flow_read_v1(request_key text,source_flow text,source_version text) returns jsonb
 language sql stable security invoker set search_path='' as $sql$select flowme_private.tu_flow_read_v1(request_key,source_flow,source_version);$sql$;
revoke all on function flowme_private.tu_flow_read_v1(text,text,text),public.flowme_tu_flow_read_v1(text,text,text) from public,anon,authenticated,service_role;
grant execute on function flowme_private.tu_flow_read_v1(text,text,text),public.flowme_tu_flow_read_v1(text,text,text) to authenticated;
create function flowme_private.tu_flow_publish_v1(command_text text,proof text)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=off
as $write$
declare
 actor uuid:=auth.uid(); secret_bytes bytea; c jsonb; p jsonb; data_rows jsonb; request_hash text; receipt_key text;
 account_row flowme_private.tu_accounts_v1%rowtype; prior flowme_private.tu_ops_v1%rowtype; key_flow text; key_ver text; next_seq bigint;
begin
 if actor is null or flowme_private.live_session_v1() is not true then return '{"ok":false,"reason":"unauthenticated"}';end if;
 if command_text is null or octet_length(command_text)>16000000 or proof is null or proof !~ '^[0-9a-f]{64}$' then return '{"ok":false,"reason":"invalid"}';end if;
 select k.secret_key into secret_bytes from flowme_private.alpha_command_signing_keys_v1 k where k.id;
 if secret_bytes is null or encode(extensions.hmac(convert_to(actor::text||E'\nflowme-tu-flow/1\n'||command_text,'UTF8'),secret_bytes,'sha256'),'hex')<>proof then return '{"ok":false,"reason":"invalid"}';end if;
 c:=command_text::jsonb;p:=c->'plan';data_rows:=p->'rows';request_hash:=c->>'hash';receipt_key:='flow-action-'||(c->>'requestId');
 if coalesce(c->>'requestId','') !~ '^[A-Za-z0-9_-]{1,140}$' or coalesce(request_hash,'') !~ '^[0-9a-f]{64}$'
 or p->>'to' is null or coalesce(c->>'kind','') not in
 ('draft.create','draft.save','draft.discard','flow.publish','flow.withdraw','import.create','import.again','import.pause','import.resume','import.anchor','import.move','import.undo','import.restore','import.resetPush')
 then return '{"ok":false,"reason":"invalid"}';end if;
 select a.* into account_row from flowme_private.tu_accounts_v1 a where a.owner_id=actor for update;
 if not found or account_row.state<>'moved' then return '{"ok":false,"reason":"not-enabled"}';end if;
 if account_row.epoch is distinct from (p->>'epoch')::integer then return '{"ok":false,"reason":"epoch-mismatch"}';end if;
 select o.* into prior from flowme_private.tu_ops_v1 o where o.owner_id=actor and o.op_id=receipt_key;
 if found then
  if prior.payload->>'hash' is distinct from request_hash or prior.kind is distinct from c->>'kind' or prior.epoch<>account_row.epoch or prior.device_id<>'flow'
    then return '{"ok":false,"reason":"idempotency-conflict"}';end if;
  return jsonb_build_object('ok',true,'subject',actor,'replay',true);
 end if;
 next_seq:=(p->>'to')::bigint;
 if account_row.seq is distinct from (p->>'from')::bigint or next_seq<=account_row.seq then return '{"ok":false,"reason":"stale"}';end if;
 if c->>'kind' in ('import.create','import.again') then
  key_flow:=p#>>'{publication,id}';key_ver:=p#>>'{publication,version}';
  -- Lock the source through commit. A repeated run uses the importer's private copy while its source is public.
  perform 1 from flowme_private.tu_flows_v1 h join flowme_private.tu_flow_versions_v1 v
    on v.flow_id=h.id and v.id=h.current_version_id and v.status='published'
    where h.id=key_flow and not h.archived and (c->>'kind'='import.again' or h.current_version_id=key_ver) for share of h;
  if not found then return '{"ok":false,"reason":"not-found"}';end if;
 end if;
 delete from flowme_private.tu_flow_versions_v1 v where v.owner_id=actor and v.status='draft'
  and v.id in (select jsonb_array_elements_text(p->'removedDrafts'));
 insert into flowme_private.tu_flows_v1(owner_id,id,source_folder_id,current_version_id,archived,derived_from,seq,created_at,updated_at)
  select actor,r.id,r.source_folder_id,r.current_version_id,r.archived,r.derived_from,r.seq,r.created_at,r.updated_at
  from jsonb_populate_recordset(null::flowme_private.tu_flows_v1,data_rows->'heads') r
  on conflict(owner_id,id) do update set source_folder_id=excluded.source_folder_id,current_version_id=excluded.current_version_id,archived=excluded.archived,derived_from=excluded.derived_from,seq=excluded.seq,updated_at=excluded.updated_at;
 insert into flowme_private.tu_flow_versions_v1(owner_id,id,flow_id,number,status,title,summary,anchor,steps,source,author_label,ext,seq,created_at,published_at)
  select actor,r.id,r.flow_id,r.number,r.status,r.title,r.summary,r.anchor,r.steps,r.source,r.author_label,r.ext,r.seq,r.created_at,r.published_at
  from jsonb_populate_recordset(null::flowme_private.tu_flow_versions_v1,data_rows->'versions') r
  on conflict(owner_id,id) do update set flow_id=excluded.flow_id,number=excluded.number,status=excluded.status,title=excluded.title,summary=excluded.summary,anchor=excluded.anchor,steps=excluded.steps,source=excluded.source,author_label=excluded.author_label,ext=excluded.ext,seq=excluded.seq,published_at=excluded.published_at;
 insert into flowme_private.tu_folders_v1(owner_id,id,parent_id,title,color,icon,end_date,pinned,sort_key,closed_on,source,ext,groups,seq,created_at,updated_at,deleted_at,delete_batch)
  select actor,r.id,r.parent_id,r.title,r.color,r.icon,r.end_date,r.pinned,r.sort_key,r.closed_on,r.source,r.ext,r.groups,r.seq,r.created_at,r.updated_at,r.deleted_at,r.delete_batch
  from jsonb_populate_recordset(null::flowme_private.tu_folders_v1,data_rows->'folders') r
  on conflict(owner_id,id) do update set parent_id=excluded.parent_id,title=excluded.title,color=excluded.color,icon=excluded.icon,end_date=excluded.end_date,pinned=excluded.pinned,sort_key=excluded.sort_key,closed_on=excluded.closed_on,source=excluded.source,ext=excluded.ext,groups=excluded.groups,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at,delete_batch=excluded.delete_batch;
 insert into flowme_private.tu_flow_imports_v1(owner_id,id,folder_id,flow_ref,anchor_date,items,paused_at,push_choice,seq,created_at,updated_at)
  select actor,r.id,r.folder_id,r.flow_ref,r.anchor_date,r.items,r.paused_at,r.push_choice,r.seq,r.created_at,r.updated_at
  from jsonb_populate_recordset(null::flowme_private.tu_flow_imports_v1,data_rows->'imports') r
  on conflict(owner_id,id) do update set folder_id=excluded.folder_id,flow_ref=excluded.flow_ref,anchor_date=excluded.anchor_date,items=excluded.items,paused_at=excluded.paused_at,push_choice=excluded.push_choice,seq=excluded.seq,updated_at=excluded.updated_at;
 insert into flowme_private.tu_tasks_v1(owner_id,id,parent_id,folder_id,title,memo,status,percent,done_on,do_unit,do_date,do_time,due_date,wait_since,sort_key,first_date,postpone_count,moved_by_hand,notify_off,repeat_from,origin,own_values,ext,groups,seq,created_at,updated_at,deleted_at,delete_batch)
  select actor,r.id,r.parent_id,r.folder_id,r.title,r.memo,r.status,r.percent,r.done_on,r.do_unit,r.do_date,r.do_time,r.due_date,r.wait_since,r.sort_key,r.first_date,r.postpone_count,r.moved_by_hand,r.notify_off,r.repeat_from,r.origin,r.own_values,r.ext,r.groups,r.seq,r.created_at,r.updated_at,r.deleted_at,r.delete_batch
  from jsonb_populate_recordset(null::flowme_private.tu_tasks_v1,data_rows->'tasks') r
  on conflict(owner_id,id) do update set parent_id=excluded.parent_id,folder_id=excluded.folder_id,title=excluded.title,memo=excluded.memo,status=excluded.status,percent=excluded.percent,done_on=excluded.done_on,do_unit=excluded.do_unit,do_date=excluded.do_date,do_time=excluded.do_time,due_date=excluded.due_date,wait_since=excluded.wait_since,sort_key=excluded.sort_key,first_date=excluded.first_date,postpone_count=excluded.postpone_count,moved_by_hand=excluded.moved_by_hand,notify_off=excluded.notify_off,repeat_from=excluded.repeat_from,origin=excluded.origin,own_values=excluded.own_values,ext=excluded.ext,groups=excluded.groups,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at,delete_batch=excluded.delete_batch;
 insert into flowme_private.tu_day_records_v1(owner_id,task_id,day,percent,moved_to,moved_unit,late_days,memo,do_time,done_subtask_ids,source,ext,at_ms,device_id,seq,created_at,updated_at,deleted_at)
  select actor,r.task_id,r.day,r.percent,r.moved_to,r.moved_unit,r.late_days,r.memo,r.do_time,r.done_subtask_ids,r.source,r.ext,r.at_ms,r.device_id,r.seq,r.created_at,r.updated_at,r.deleted_at
  from jsonb_populate_recordset(null::flowme_private.tu_day_records_v1,coalesce(data_rows->'dayRecords','[]'::jsonb)) r
  on conflict(owner_id,task_id,day) do update set percent=excluded.percent,moved_to=excluded.moved_to,moved_unit=excluded.moved_unit,late_days=excluded.late_days,memo=excluded.memo,do_time=excluded.do_time,done_subtask_ids=excluded.done_subtask_ids,source=excluded.source,ext=excluded.ext,at_ms=excluded.at_ms,device_id=excluded.device_id,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at;
 insert into flowme_private.tu_repeats_v1(owner_id,id,folder_id,title,memo,"time",checklist,rule,start_date,ends,stopped_on,prev_repeat_id,notify_off,origin,ext,groups,delete_batch,seq,created_at,updated_at,deleted_at)
  select actor,r.id,r.folder_id,r.title,r.memo,r."time",r.checklist,r.rule,r.start_date,r.ends,r.stopped_on,r.prev_repeat_id,r.notify_off,r.origin,r.ext,r.groups,r.delete_batch,r.seq,r.created_at,r.updated_at,r.deleted_at
  from jsonb_populate_recordset(null::flowme_private.tu_repeats_v1,data_rows->'repeats') r
  on conflict(owner_id,id) do update set folder_id=excluded.folder_id,title=excluded.title,memo=excluded.memo,"time"=excluded."time",checklist=excluded.checklist,rule=excluded.rule,start_date=excluded.start_date,ends=excluded.ends,stopped_on=excluded.stopped_on,prev_repeat_id=excluded.prev_repeat_id,notify_off=excluded.notify_off,origin=excluded.origin,ext=excluded.ext,groups=excluded.groups,delete_batch=excluded.delete_batch,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at;
 insert into flowme_private.tu_occurrences_v1(owner_id,repeat_id,day,status,percent,"time",title_snapshot,done_on,done_item_ids,detached_task_id,memo,ext,at_ms,device_id,seq,created_at,updated_at,deleted_at)
  select actor,r.repeat_id,r.day,r.status,r.percent,r."time",r.title_snapshot,r.done_on,r.done_item_ids,r.detached_task_id,r.memo,r.ext,r.at_ms,r.device_id,r.seq,r.created_at,r.updated_at,r.deleted_at
  from jsonb_populate_recordset(null::flowme_private.tu_occurrences_v1,data_rows->'occurrences') r
  on conflict(owner_id,repeat_id,day) do update set status=excluded.status,percent=excluded.percent,"time"=excluded."time",title_snapshot=excluded.title_snapshot,done_on=excluded.done_on,done_item_ids=excluded.done_item_ids,detached_task_id=excluded.detached_task_id,memo=excluded.memo,ext=excluded.ext,at_ms=excluded.at_ms,device_id=excluded.device_id,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at;

 update flowme_private.tu_accounts_v1 a set seq=next_seq,updated_at=statement_timestamp() where a.owner_id=actor;
 insert into flowme_private.tu_ops_v1(owner_id,op_id,cmd_id,batch_id,epoch,seq,device_id,kind,entity_id,payload,result,effect,client_at)
 values(actor,receipt_key,receipt_key,receipt_key,account_row.epoch,next_seq,'flow',c->>'kind',coalesce(p#>>'{outcome,flowId}',p#>>'{outcome,importId}'),
 jsonb_build_object('kind',c->>'kind','hash',request_hash),'applied',p->'outcome',null);
 if flowme_private.live_session_v1() is not true then raise insufficient_privilege;end if;
 return jsonb_build_object('ok',true,'subject',actor,'replay',false);
exception when insufficient_privilege then return '{"ok":false,"reason":"unauthenticated"}';
end;$write$;
create function public.flowme_tu_flow_publish_v1(command_text text,proof text) returns jsonb language sql volatile security invoker set search_path=''
as $sql$select flowme_private.tu_flow_publish_v1(command_text,proof);$sql$;
revoke all on function flowme_private.tu_flow_publish_v1(text,text),public.flowme_tu_flow_publish_v1(text,text) from public,anon,authenticated,service_role;
grant execute on function flowme_private.tu_flow_publish_v1(text,text),public.flowme_tu_flow_publish_v1(text,text) to authenticated;

-- Normal task mutations keep their historical dispatcher and result format. Signed flow rescheduling has its own transaction.
alter function flowme_private.tu_operation_internal_v1(jsonb,jsonb) rename to tu_operation_before_flow_v1;
create function flowme_private.tu_operation_internal_v1(op jsonb,mark jsonb) returns jsonb language plpgsql volatile security invoker set search_path=''
as $guard$
declare actor uuid:=auth.uid(); target_id text:=op->>'id'; prior_when jsonb;old_manual boolean; undo_manual boolean;answer jsonb;
begin
 if op->>'kind'='conflict.resolve' then
  select c.entity_id into target_id from flowme_private.tu_conflicts_v1 c where c.owner_id=actor and c.id=op->>'id' and c.grp='when';
 end if;
 if op->>'kind' in ('task.move','conflict.resolve') then
  select jsonb_build_array(t.do_unit,t.do_date,t.do_time),t.moved_by_hand into prior_when,old_manual from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=target_id;
 end if;
 answer:=flowme_private.tu_operation_before_flow_v1(op,mark);
 if op->>'kind' in ('task.move','conflict.resolve') and exists(
  select 1 from flowme_private.tu_tasks_v1 t join flowme_private.tu_flow_imports_v1 i on i.owner_id=t.owner_id and i.id=t.origin->>'import_id'
   where t.owner_id=actor and t.id=target_id and jsonb_build_array(t.do_unit,t.do_date,t.do_time) is distinct from prior_when and i.flow_ref#>>'{flow,anchor}'='last'
   and i.flow_ref->>'undone'='false' and i.anchor_date<t.do_date)
 then raise exception using errcode='TU001',message='date';end if;
 if op->>'kind' in ('task.move','conflict.resolve') and old_manual is not null then
  if op ? 'undoOf' then select (o.effect->>'manualBefore')::boolean into undo_manual from flowme_private.tu_ops_v1 o where o.owner_id=actor and o.op_id=op->>'undoOf';end if;
  update flowme_private.tu_tasks_v1 t set moved_by_hand=coalesce(undo_manual,true) where t.owner_id=actor and t.id=target_id
    and jsonb_build_array(t.do_unit,t.do_date,t.do_time) is distinct from prior_when
    and exists(select 1 from flowme_private.tu_flow_imports_v1 i where i.owner_id=t.owner_id and i.id=t.origin->>'import_id' and i.flow_ref->>'undone'='false');
  if found then answer:=jsonb_set(answer,'{effect}',coalesce(nullif(answer->'effect','null'::jsonb),'{}'::jsonb)||jsonb_build_object('manualBefore',old_manual));end if;
 end if;
 return answer;
end;$guard$;
revoke all on function flowme_private.tu_operation_internal_v1(jsonb,jsonb) from public,anon,authenticated,service_role;

create or replace function flowme_private.tu_backup_document_v1()
returns jsonb language plpgsql stable security invoker set search_path='' set row_security=off
as $backup$
declare actor uuid:=auth.uid(); table_rows jsonb; head jsonb; totals jsonb; wire text; owner_ref text:='~flowme-tu-owner~';
begin
  if actor is null then raise insufficient_privilege;end if;
  select jsonb_build_object(
    'tu_accounts_v1',coalesce((select jsonb_agg(to_jsonb(row_data)) from (
      select r.state,r.epoch,r.seq,r.purge_floor,r.schema_version,r.migration_id,r.moved_at,r.return_until,
        r.settings,r.created_at,r.updated_at,r.settings_seq,r.settings_at
        from flowme_private.tu_accounts_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_folders_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (
      select r.id,r.parent_id,r.title,r.color,r.icon,r.end_date,r.pinned,r.sort_key,
        r.closed_on,r.source,r.ext,r.groups,r.seq,r.created_at,r.updated_at,r.deleted_at,
        r.delete_batch
        from flowme_private.tu_folders_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_tasks_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (
      select r.id,r.parent_id,r.folder_id,r.title,r.memo,r.status,r.percent,r.done_on,
        r.do_unit,r.do_date,r.do_time,r.due_date,r.wait_since,r.sort_key,r.first_date,r.postpone_count,
        r.moved_by_hand,r.notify_off,r.repeat_from,r.origin,r.own_values,r.ext,r.groups,r.seq,
        r.created_at,r.updated_at,r.deleted_at,r.delete_batch
        from flowme_private.tu_tasks_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_day_records_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.task_id,row_data.day) from (
      select r.task_id,r.day,r.percent,r.moved_to,r.moved_unit,r.late_days,r.memo,r.do_time,
        r.done_subtask_ids,r.source,r.ext,r.at_ms,r.device_id,r.seq,r.created_at,r.updated_at,
        r.deleted_at
        from flowme_private.tu_day_records_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_ops_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.op_id) from (
      select r.op_id,r.cmd_id,r.batch_id,r.epoch,r.seq,r.device_id,r.kind,r.entity_id,
        r.payload,r.result,r.effect,r.client_at,r.server_at
        from flowme_private.tu_ops_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_conflicts_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (
      select r.id,r.entity,r.entity_id,r.grp,r.kept,r.other,r.ext,r.seq,
        r.created_at,r.updated_at,r.resolved_at,r.resolution,r.resolved_by
        from flowme_private.tu_conflicts_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_repeats_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (
      select r.id,r.folder_id,r.title,r.memo,r."time",r.checklist,r.rule,r.start_date,
        r.ends,r.stopped_on,r.prev_repeat_id,r.notify_off,r.origin,r.ext,r.groups,r.delete_batch,
        r.seq,r.created_at,r.updated_at,r.deleted_at
        from flowme_private.tu_repeats_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_occurrences_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.repeat_id,row_data.day) from (
      select r.repeat_id,r.day,r.status,r.percent,r."time",r.title_snapshot,r.done_on,r.done_item_ids,
        r.detached_task_id,r.memo,r.ext,r.at_ms,r.device_id,r.seq,r.created_at,r.updated_at,
        r.deleted_at
        from flowme_private.tu_occurrences_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_day_memos_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (
      select r.id,r.day,r.folder_id,r.body,r.sort_key,r.origin,r.ext,r.groups,
        r.delete_batch,r.seq,r.created_at,r.updated_at,r.deleted_at
        from flowme_private.tu_day_memos_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_migrations_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.committed_at,row_data.id) from (
      select r.id,r.status,r.rules_version,r.source_revision,r.source_token,r.request_hash,r.preview_digest,r.snapshot,
        r.answers,r.counts,r.checks,r.retained_repeat_days,r.seq_at_commit,r.discarded,r.committed_at,r.returned_at,
        r.return_fence
        from flowme_private.tu_migrations_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_migration_ledger_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.migration_id,row_data.doc_id,row_data.line_index) from (
      select r.migration_id,r.doc_id,r.line_index,r.line_id,r.raw,r.kind,r.dest,r.dest_id,
        r.dest_field,r.note
        from flowme_private.tu_migration_ledger_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_review_items_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.migration_id,row_data.doc_id,row_data.line_index,row_data.id) from (
      select r.migration_id,r.id,r.source,r.doc_id,r.line_id,r.line_index,r.raw,r.reason,
        r.state,r.resolution,r.seq,r.created_at,r.resolved_at
        from flowme_private.tu_review_items_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_flow_imports_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (
      select r.id,r.folder_id,r.flow_ref,r.anchor_date,r.items,r.paused_at,r.push_choice,r.seq,
        r.created_at,r.updated_at
        from flowme_private.tu_flow_imports_v1 r where r.owner_id=actor) row_data),'[]'::jsonb)
,
    'tu_flows_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (select r.id,r.source_folder_id,r.current_version_id,r.archived,r.derived_from,r.seq,r.created_at,r.updated_at
      from flowme_private.tu_flows_v1 r where r.owner_id=actor) row_data),'[]'::jsonb),
    'tu_flow_versions_v1',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.seq,row_data.id) from (select r.id,r.flow_id,r.number,r.status,r.title,r.summary,r.anchor,r.steps,r.source,r.author_label,r.ext,r.seq,r.created_at,r.published_at
      from flowme_private.tu_flow_versions_v1 r where r.owner_id=actor) row_data),'[]'::jsonb)
  ) into table_rows;
  head:=table_rows#>'{tu_accounts_v1,0}';
  select jsonb_object_agg(t.name,jsonb_array_length(t.rows_value)) into totals from jsonb_each(table_rows) t(name,rows_value);
  wire:=table_rows::text;
  -- Rebinding the one token to the restoring owner recreates account references inside old snapshots and receipt payloads.
  while strpos(wire,owner_ref)>0 loop owner_ref:='~flowme-tu-owner~'||flowme_private.tu_migration_hash_v1(owner_ref);end loop;
  return jsonb_build_object('format','flowme-tu-backup/2','schemaVersion',coalesce((head->>'schema_version')::int,1),
    'scope','server-snapshot','exportedAt',statement_timestamp(),'state',coalesce(head->>'state','legacy'),
    'epoch',coalesce((head->>'epoch')::int,0),'cursor',coalesce((head->>'seq')::bigint,0),
    'ownerRef',owner_ref,'counts',totals,'tables',replace(wire,actor::text,owner_ref)::jsonb);
end;
$backup$;

commit;
