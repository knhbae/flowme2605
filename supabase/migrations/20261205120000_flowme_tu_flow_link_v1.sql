-- 20261205120000 Flow 링크로 보내기 1단계 (FLOW-WRITE-SEND-PLAN-v2 §2-2 원칙 3·4, §6-2 DB-1). Not applied by this change: the
-- operator backs up, runs the read-only check, applies, and checks again.
-- The app's new request link.create publishes the send sheet's draft at once as a new Flow (new flow-/fver- ids) marked
-- unlisted in tu_flow_versions_v1.ext ({"visibility":"unlisted"}): no table change, ext is jsonb already, and the public
-- projection (tu_flow_project_v1, 20261204100000) names its own keys only, so the mark never reaches a reader.
-- Only flowme_private.tu_flow_publish_v1(text,text) changes (body of 20261126160000, verbatim, plus):
--   1. 'link.create' joins the kinds it accepts (receipts in tu_ops_v1 keep that kind);
--   2. for links only (the head's current version is unlisted): a plan may not reopen a link turned off or move its current
--      version ('withdrawn'), and may not move the current version of a live link ('link-fixed'). Other Flows as before: a
--      public Flow taken down still takes a new 판 on the same Flow. The app refuses both before signing
--      (lib/flow/task-unit/server/flow-plan.ts); this is the same rule in the database (memory backend: flow-state.ts
--      fixedHeadRefusal).
-- Signature, return type, language plpgsql volatile security definer, search_path '', row_security off, owner and ACL as
-- before (create or replace keeps owner and grants: execute for authenticated only). No grant changes: the login-free
-- read is public.flowme_tu_flow_public_v1, anon execute since 20261123190000 (applied 11/23); nothing new for anon.
--   base    7c5f1d804c4d57b9189932abbb946c4e  (20261126160000_flowme_tu_repeat_extras_v1.sql, applied 11/26, md5 matched then)
--   applied b822a4a8ecb0efac2f98649b5a0e68f6
-- Read-only check before and after: supabase/operator/20261205120000_flowme_tu_flow_link_v1_verify.sql (PASS_BASE before,
-- PASS_APPLIED after). Rollback: supabase/rollback/20261205120000_flowme_tu_flow_link_v1.sql.
-- Order: apply this before the app's link switch is on (FLOWME_ALPHA_TU_PUBLIC + _APPROVAL); without it link.create
-- answers 'invalid' (the app shows "링크를 만들지 못했어요"), nothing is written.
-- The guard takes the base or the applied body (running it twice is a no-op); the md5 is read again before commit.
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $guard$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_flow_publish_v1(text,text)');
  if got is distinct from '7c5f1d804c4d57b9189932abbb946c4e' and got is distinct from 'b822a4a8ecb0efac2f98649b5a0e68f6' then
    raise exception 'BASE_CHANGED tu_flow_publish_v1(text,text) expected 7c5f1d804c4d57b9189932abbb946c4e or b822a4a8ecb0efac2f98649b5a0e68f6 got %',got;
  end if;
end;
$guard$;

create or replace function flowme_private.tu_flow_publish_v1(command_text text,proof text)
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
 ('draft.create','draft.save','draft.discard','flow.publish','flow.withdraw','link.create','import.create','import.again','import.pause','import.resume','import.anchor','import.move','import.undo','import.restore','import.resetPush')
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
 -- 20261205120000 Flow 링크로 보내기 1단계, links only (the app's planFlow refuses both first): a link turned off never
 -- reopens and its current version never moves (a new link is a new Flow, a new address); a live link's current version
 -- never moves. Other Flows as before (a public Flow taken down takes a new 판 on the same Flow).
 if exists(select 1 from jsonb_populate_recordset(null::flowme_private.tu_flows_v1,data_rows->'heads') r
   join flowme_private.tu_flows_v1 h on h.owner_id=actor and h.id=r.id
   join flowme_private.tu_flow_versions_v1 v on v.owner_id=h.owner_id and v.flow_id=h.id and v.id=h.current_version_id
   where v.ext->>'visibility'='unlisted' and h.archived
     and (r.archived is not true or r.current_version_id is distinct from h.current_version_id))
 then return '{"ok":false,"reason":"withdrawn"}';end if;
 if exists(select 1 from jsonb_populate_recordset(null::flowme_private.tu_flows_v1,data_rows->'heads') r
   join flowme_private.tu_flows_v1 h on h.owner_id=actor and h.id=r.id
   join flowme_private.tu_flow_versions_v1 v on v.owner_id=h.owner_id and v.flow_id=h.id and v.id=h.current_version_id
   where v.ext->>'visibility'='unlisted' and r.current_version_id is distinct from h.current_version_id)
 then return '{"ok":false,"reason":"link-fixed"}';end if;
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
 insert into flowme_private.tu_repeats_v1(owner_id,id,folder_id,title,memo,"time",checklist,rule,start_date,ends,stopped_on,prev_repeat_id,notify_off,origin,ext,groups,delete_batch,seq,created_at,updated_at,deleted_at,goal,own_values)
  select actor,r.id,r.folder_id,r.title,r.memo,r."time",r.checklist,r.rule,r.start_date,r.ends,r.stopped_on,r.prev_repeat_id,r.notify_off,r.origin,r.ext,r.groups,r.delete_batch,r.seq,r.created_at,r.updated_at,r.deleted_at,r.goal,coalesce(r.own_values,'{}'::jsonb)
  from jsonb_populate_recordset(null::flowme_private.tu_repeats_v1,data_rows->'repeats') r
  on conflict(owner_id,id) do update set goal=excluded.goal,own_values=excluded.own_values,folder_id=excluded.folder_id,title=excluded.title,memo=excluded.memo,"time"=excluded."time",checklist=excluded.checklist,rule=excluded.rule,start_date=excluded.start_date,ends=excluded.ends,stopped_on=excluded.stopped_on,prev_repeat_id=excluded.prev_repeat_id,notify_off=excluded.notify_off,origin=excluded.origin,ext=excluded.ext,groups=excluded.groups,delete_batch=excluded.delete_batch,seq=excluded.seq,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at;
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

do $after$
declare got text;
begin
  select md5(replace(p.prosrc,E'\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_flow_publish_v1(text,text)');
  if got is distinct from 'b822a4a8ecb0efac2f98649b5a0e68f6' then
    raise exception 'AFTER_MISMATCH tu_flow_publish_v1(text,text) expected b822a4a8ecb0efac2f98649b5a0e68f6 got %',got;
  end if;
end;
$after$;

commit;
