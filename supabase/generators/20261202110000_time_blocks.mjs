// Generates supabase/{migrations,rollback,operator} files for 20261202110000_flowme_tu_time_blocks_v1 from the repository's
// latest definition of every replaced function. Run from the repo root: node supabase/generators/20261202110000_time_blocks.mjs
// Rebase: when a newer migration (e.g. 하는 중 모델 v2) replaces tu_operation_internal_v1, add its file to the repo and run this
// again; the block dispatch is inserted into that newer body and every md5 in the four files follows. Nothing is applied.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const NAME = '20261202110000_flowme_tu_time_blocks_v1';
const root = process.cwd();
const migDir = path.join(root, 'supabase/migrations');
const md5 = s => crypto.createHash('md5').update(s.replace(/\r/g, ''), 'utf8').digest('hex');
const LF = s => s.replace(/\r\n/g, '\n');
const re = /create\s+(?:or\s+replace\s+)?function\s+flowme_private\.([a-z0-9_]+)\s*\(([^)]*)\)\s*returns[\s\S]*?\bas\s+(\$[a-z_]*\$)([\s\S]*?)\3\s*;/gi;

// Latest definition (header + body) of each function, from every migration before this one, in file order.
const latest = new Map();
for (const file of fs.readdirSync(migDir).filter(f => f.endsWith('.sql') && f < NAME).sort()) {
  const text = LF(fs.readFileSync(path.join(migDir, file), 'utf8'));
  for (const m of text.matchAll(re)) latest.set(m[1], { file, full: m[0], tag: m[3], body: m[4] });
}
const replaceOnce = (s, a, b, label) => {
  const n = s.split(a).length - 1;
  if (n !== 1) throw Error(`${label}: expected one match, found ${n}`);
  return s.replace(a, () => b);
};
const B = String.fromCharCode(92);

const edits = {
  tu_operation_internal_v1: body => replaceOnce(body,
    ` if op->>'kind' in ('note.put','note.delete','note.undo') then
   return flowme_private.tu_record_note_op_v2(op,mark);
 end if;
`, ` if op->>'kind' in ('note.put','note.delete','note.undo') then
   return flowme_private.tu_record_note_op_v2(op,mark);
 end if;
 if op->>'kind' in ('block.put','block.delete') then
   return flowme_private.tu_time_block_op_v1(op,mark);
 end if;
`, 'operation dispatch'),
  tu_account_clear_v1: body => replaceOnce(replaceOnce(body,
    `'tu_flow_imports_v1','tu_flows_v1','tu_flow_versions_v1','tu_push_v1','tu_record_notes_v1')))) then return false;end if;`,
    `'tu_flow_imports_v1','tu_flows_v1','tu_flow_versions_v1','tu_push_v1','tu_record_notes_v1','tu_time_blocks_v1')))) then return false;end if;`, 'owner tables'),
    `'tu_flow_imports_v1','tu_flows_v1','tu_flow_versions_v1','tu_push_v1','tu_record_notes_v1'))) then return false;end if;`,
    `'tu_flow_imports_v1','tu_flows_v1','tu_flow_versions_v1','tu_push_v1','tu_record_notes_v1','tu_time_blocks_v1'))) then return false;end if;`, 'child tables'),
  tu_page_internal_v1: body => replaceOnce(replaceOnce(replaceOnce(body,
    `    union all select x.seq from flowme_private.tu_record_notes_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=hi
`, `    union all select x.seq from flowme_private.tu_record_notes_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=hi
    union all select x.seq from flowme_private.tu_time_blocks_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=hi
`, 'page cutoff'),
    `x.seq,x.target_type,x.target_id,x.day) from flowme_private.tu_record_notes_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
`, `x.seq,x.target_type,x.target_id,x.day) from flowme_private.tu_record_notes_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
      'timeBlocks',coalesce((select jsonb_agg(to_jsonb(x)-array['owner_id','task_fk'] order by x.seq,x.id collate pg_catalog."C") from flowme_private.tu_time_blocks_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
`, 'page rows'),
    `member.name in ('repeats','occurrences','dayMemos','preferences','recordNotes')`,
    `member.name in ('repeats','occurrences','dayMemos','preferences','recordNotes','timeBlocks')`, 'page quiet'),
  tu_backup_document_v1: body => replaceOnce(body,
    `x.seq,x.target_type,x.target_id,x.day)) from flowme_private.tu_record_notes_v1 x where x.owner_id=actor having count(*)>0),'{}'::jsonb);
`, `x.seq,x.target_type,x.target_id,x.day)) from flowme_private.tu_record_notes_v1 x where x.owner_id=actor having count(*)>0),'{}'::jsonb);
  table_rows:=table_rows || coalesce((select jsonb_build_object('tu_time_blocks_v1',jsonb_agg(to_jsonb(x)-array['owner_id','task_fk'] order by x.seq,x.id collate pg_catalog."C")) from flowme_private.tu_time_blocks_v1 x where x.owner_id=actor having count(*)>0),'{}'::jsonb);
`, 'backup rows'),
};
const signatures = {
  tu_operation_internal_v1: 'tu_operation_internal_v1(jsonb,jsonb)',
  tu_account_clear_v1: 'tu_account_clear_v1()',
  tu_page_internal_v1: 'tu_page_internal_v1(bigint,bigint,integer,boolean)',
  tu_backup_document_v1: 'tu_backup_document_v1()',
};
const replaced = Object.keys(edits).map(name => {
  const def = latest.get(name);
  if (!def) throw Error('no definition of ' + name);
  const body = edits[name](def.body);
  return { name, signature: signatures[name], file: def.file, before: md5(def.body), after: md5(body),
    oldSql: def.full, newSql: def.full.replace(def.tag + def.body + def.tag, () => def.tag + body + def.tag) };
});

const OP_BODY = `
declare
  actor uuid:=auth.uid(); kind text:=op->>'kind'; block_id text:=op->>'id'; target text:=op->>'targetId';
  prior flowme_private.tu_time_blocks_v1%rowtype; had_prior boolean; day_key date; start_at integer; span integer; live integer;
begin
  -- Shape first (the same checks as isTuOp in lib/flow/task-unit/model/wire.ts), then the decision of
  -- timeBlockDecision in model/time-blocks.ts: id, missing, shape (another task), noop, limit (4 a day), write.
  if kind='block.put' then
    if not flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at','target','targetId','day','start','minutes'])
       or op->>'target' is distinct from 'task'
       or not flowme_private.tu_text_internal_v1(op->'id',1,160)
       or not flowme_private.tu_text_internal_v1(op->'targetId',1,160) or target !~ '[^[:space:]]'
       or not flowme_private.tu_date_internal_v1(op->'day')
       or not flowme_private.tu_uint_internal_v1(op->'start') or not flowme_private.tu_uint_internal_v1(op->'minutes')
       or (op->>'start')::numeric>1439 or (op->>'minutes')::numeric<5 or (op->>'minutes')::numeric>1440
       or (op->>'start')::numeric+(op->>'minutes')::numeric>1440 then
      raise exception using errcode='TU001',message='shape';
    end if;
  elsif kind='block.delete' then
    if not flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at']) or not flowme_private.tu_text_internal_v1(op->'id',1,160) then
      raise exception using errcode='TU001',message='shape';
    end if;
  else
    raise exception using errcode='TU001',message='shape';
  end if;
  if block_id !~ '^block-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception using errcode='TU001',message='id';
  end if;
  select * into prior from flowme_private.tu_time_blocks_v1 b where b.owner_id=actor and b.id=block_id for update;
  had_prior:=found;
  if kind='block.delete' then
    if not had_prior then raise exception using errcode='TU001',message='missing'; end if;
    if prior.deleted_at is not null then return '{"result":"noop"}'::jsonb; end if;
    update flowme_private.tu_time_blocks_v1 b set deleted_at=now(),seq=(mark->>'s')::bigint,at_ms=(mark->>'t')::bigint,
      device_id=mark->>'d',updated_at=now() where b.owner_id=actor and b.id=block_id;
    return '{"result":"applied"}'::jsonb;
  end if;
  day_key:=(op->>'day')::date; start_at:=(op->>'start')::integer; span:=(op->>'minutes')::integer;
  if had_prior and (prior.target_type<>'task' or prior.target_id<>target) then
    raise exception using errcode='TU001',message='shape';
  end if;
  if not exists(select from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=target and t.deleted_at is null) then
    raise exception using errcode='TU001',message='missing';
  end if;
  if had_prior and prior.deleted_at is null and prior.day=day_key and prior.start_min=start_at and prior.minutes=span then
    return '{"result":"noop"}'::jsonb;
  end if;
  select count(*) into live from flowme_private.tu_time_blocks_v1 b where b.owner_id=actor and b.target_type='task'
    and b.target_id=target and b.day=day_key and b.deleted_at is null and b.id<>block_id;
  if live>=4 then raise exception using errcode='TU001',message='limit'; end if;
  insert into flowme_private.tu_time_blocks_v1(owner_id,id,target_type,target_id,day,start_min,minutes,seq,at_ms,device_id)
    values(actor,block_id,'task',target,day_key,start_at,span,(mark->>'s')::bigint,(mark->>'t')::bigint,mark->>'d')
    on conflict(owner_id,id) do update set day=excluded.day,start_min=excluded.start_min,minutes=excluded.minutes,seq=excluded.seq,
      at_ms=excluded.at_ms,device_id=excluded.device_id,deleted_at=null,updated_at=now();
  return '{"result":"applied"}'::jsonb;
end;
`;
const OP_SQL = `create or replace function flowme_private.tu_time_block_op_v1(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path=''
as $block$${OP_BODY}$block$;
revoke all on function flowme_private.tu_time_block_op_v1(jsonb,jsonb) from public,anon,authenticated,service_role;
`;
const OP_MD5 = md5(OP_BODY);

const TABLE_SQL = `create table if not exists flowme_private.tu_time_blocks_v1 (
  owner_id uuid not null references flowme_private.tu_accounts_v1 on delete cascade,
  id text not null check (char_length(id) between 1 and 160),
  target_type text not null check (target_type in ('task','repeat')),
  target_id text not null check (char_length(target_id) between 1 and 160),
  day date not null,
  start_min smallint not null check (start_min between 0 and 1439),
  minutes smallint not null check (minutes between 5 and 1440),
  seq bigint not null check (seq >= 0),
  at_ms bigint not null, device_id text not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz,
  task_fk text generated always as (case when target_type='task' then target_id end) stored,
  primary key (owner_id,id),
  foreign key (owner_id,task_fk) references flowme_private.tu_tasks_v1(owner_id,id) on delete cascade,
  check (start_min + minutes <= 1440)
);
create index if not exists tu_time_blocks_owner_seq_v1 on flowme_private.tu_time_blocks_v1(owner_id,seq);
create index if not exists tu_time_blocks_target_v1 on flowme_private.tu_time_blocks_v1(owner_id,target_type,target_id,day);
create index if not exists tu_time_blocks_task_v1 on flowme_private.tu_time_blocks_v1(owner_id,task_fk);
alter table flowme_private.tu_time_blocks_v1 enable row level security;
revoke all on flowme_private.tu_time_blocks_v1 from public,anon,authenticated,service_role;
`;

const CR = "E'" + B + "r'";
const guardRows = (rows, extra = '') => `do $guard$
declare r record; got text;
begin
  for r in select * from (values
${rows.map(([sig, a, b]) => `      ('${sig}',${a === null ? 'null::text' : `'${a}'`},'${b}')`).join(',\n')}
    ) v(signature,base_md5,applied_md5) loop
    select md5(replace(p.prosrc,${CR},'')) into got from pg_proc p
      where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if got is distinct from r.base_md5 and got is distinct from r.applied_md5 then
      raise exception 'BASE_CHANGED % expected % or % got %',r.signature,r.base_md5,r.applied_md5,got;
    end if;
  end loop;${extra}
end;
$guard$;
`;
const helperCheck = `
  if to_regprocedure('flowme_private.tu_keys_internal_v1(jsonb,text[],text[])') is null
     or to_regprocedure('flowme_private.tu_text_internal_v1(jsonb,integer,integer)') is null
     or to_regprocedure('flowme_private.tu_date_internal_v1(jsonb)') is null
     or to_regprocedure('flowme_private.tu_uint_internal_v1(jsonb)') is null then
    raise exception 'BASE_CHANGED helper missing';
  end if;`;
const applyRows = [...replaced.map(r => [r.signature, r.before, r.after]), ['tu_time_block_op_v1(jsonb,jsonb)', null, OP_MD5]];

const up = `-- 시간 조각 (planning TIME-BLOCKS-PLAN-v1.md 안 A; 사용자 12/1 승인: 새 표 tu_time_blocks_v1 + 저장 함수 조각 명령 + 계정 삭제·
-- 백업 반영). One row = one extra slot of a task on the timetable: target (task), day, start (minutes after midnight), length.
-- do_time stays the task's representative time; nothing existing is converted. Mirrors lib/flow/task-unit/model/time-blocks.ts
-- (timeBlockDecision) and model/wire.ts (block.put / block.delete, timeBlocks rows).
-- Generated by supabase/generators/20261202110000_time_blocks.mjs from the bodies below (rerun it to rebase).
-- Not applied by this change: the operator backs up, applies, then runs the _verify file.
--   tu_time_blocks_v1                       new table: RLS on, no grants (only the RPC functions reach it); a task's hard delete
--                                            (trash purge, account erase) cascades; a soft delete leaves the rows (the app hides
--                                            them with the task and they come back with it)
--   tu_time_block_op_v1(jsonb,jsonb)        new: block.put (place, move, resize; at most 4 live blocks per task and day) and
--                                            block.delete (tombstone). Undo is the opposite put/delete sent by the app.
${replaced.map(r => `--   ${(r.signature).padEnd(40)}replaced (body of ${r.file.slice(0, 14)})`).join('\n')}
--     operation: dispatches block.put / block.delete · account clear: the new table in both owner/child allowlists ·
--     page: sends timeBlocks rows (only once an account has one, like recordNotes) · backup: tu_time_blocks_v1 when non-empty
-- Rollout: T0 this → T1 app reading timeBlocks (already in the same app build, TIME_BLOCKS_WRITE false) → T2 TIME_BLOCKS_WRITE.
-- Older apps keep only the row families they know (knownRows), so timeBlocks rows never break them. A device still on an app
-- that ignores timeBlocks moves its cursor past them; give every device the T1 app before T2.
-- Rollback: supabase/rollback/${NAME}.sql (stops block writes, keeps the table and its rows).
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
${guardRows(applyRows, helperCheck)}
${TABLE_SQL}
${OP_SQL}
${replaced.map(r => r.newSql).join('\n\n')}

commit;
`;

const internal = replaced.find(r => r.name === 'tu_operation_internal_v1');
const kept = replaced.filter(r => r.name !== 'tu_operation_internal_v1');
const down = `-- Rollback of ${NAME}: block writes stop (tu_operation_internal_v1 back to its ${internal.file.slice(0, 14)} body, so block.put /
-- block.delete are refused as 'shape'; tu_time_block_op_v1 dropped). Kept on purpose: tu_time_blocks_v1 and its rows, and the
-- three replaced readers (${kept.map(r => r.name).join(', ')}): they only add the kept table to pulls, backups and the account-erase
-- allowlist, so account deletion and backup stay correct while the rows exist. Reapply restores writes; no row changes here.
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
${guardRows([[internal.signature, internal.after, internal.before], ...kept.map(r => [r.signature, r.after, r.after])])}
${internal.oldSql}

drop function if exists flowme_private.tu_time_block_op_v1(jsonb,jsonb);

commit;
`;

const md5q = `md5(replace(p.prosrc,${CR},''))`;
const precheckRows = [...replaced.map(r => [r.signature, r.before, r.after]), ['tu_time_block_op_v1(jsonb,jsonb)', '', OP_MD5]];
const precheck = `-- Read-only precheck for ${NAME}. Changes nothing. One line per function: BASE (before apply), APPLIED, ABSENT or CHANGED.
begin read only;
set local search_path=pg_catalog;
select v.signature,
       case when got is null and v.base_md5='' then 'ABSENT' when got=v.base_md5 then 'BASE' when got=v.applied_md5 then 'APPLIED' else 'CHANGED' end
         || '|' || coalesce(got,'-') as state
  from (values
${precheckRows.map(([sig, a, b]) => `    ('${sig}','${a}','${b}')`).join(',\n')}
  ) v(signature,base_md5,applied_md5)
  left join lateral (select ${md5q} as got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||v.signature)) g on true
 order by 1;
select to_regclass('flowme_private.tu_time_blocks_v1') is not null as table_exists;
rollback;
`;

const verify = `-- Read-only post-apply verification of ${NAME}. Changes nothing.
begin read only;
set local search_path=pg_catalog;
do $guard$
declare r record; got text;
begin
  for r in select * from (values
${[...replaced.map(r => [r.signature, r.after]), ['tu_time_block_op_v1(jsonb,jsonb)', OP_MD5]].map(([sig, h]) => `      ('${sig}','${h}')`).join(',\n')}
    ) v(signature,applied_md5) loop
    select ${md5q} into got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if got is distinct from r.applied_md5 then
      raise exception 'BASE_CHANGED % expected % got %',r.signature,r.applied_md5,got;
    end if;
  end loop;
end;
$guard$;
do $acl$
begin
  if exists(select from (values ('anon'),('authenticated'),('service_role')) actor(role_name)
       where has_function_privilege(actor.role_name,'flowme_private.tu_time_block_op_v1(jsonb,jsonb)','execute')
          or has_table_privilege(actor.role_name,'flowme_private.tu_time_blocks_v1','select')
          or has_table_privilege(actor.role_name,'flowme_private.tu_time_blocks_v1','insert')) then
    raise exception 'TIME_BLOCKS_ACL_CHANGED';
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid='flowme_private.tu_time_blocks_v1'::regclass) then
    raise exception 'TIME_BLOCKS_RLS_OFF';
  end if;
end;
$acl$;
-- How many blocks exist (0 until the app's TIME_BLOCKS_WRITE is turned on).
select count(*) as time_blocks, count(*) filter (where deleted_at is null) as live_blocks from flowme_private.tu_time_blocks_v1;
rollback;
`;

fs.writeFileSync(path.join(root, 'supabase/migrations', NAME + '.sql'), up);
fs.writeFileSync(path.join(root, 'supabase/rollback', NAME + '.sql'), down);
fs.writeFileSync(path.join(root, 'supabase/operator', NAME + '_precheck.sql'), precheck);
fs.writeFileSync(path.join(root, 'supabase/operator', NAME + '_verify.sql'), verify);
console.log(JSON.stringify({ op: OP_MD5, replaced: replaced.map(r => ({ name: r.name, from: r.file, before: r.before, after: r.after })) }, null, 1));
