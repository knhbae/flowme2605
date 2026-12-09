// Generates supabase/{migrations,rollback,operator} files for 20261208150000_flowme_tu_repeat_stop_v1, the step after the
// next15 SQL line (alarm 00 → 01 → 02 → item 6 → fix 20261208120000 → this).
// Run from the repo root: node supabase/generators/20261208150000_repeat_stop.mjs
// It reads the latest definitions of tu_apply_internal_v1 (the fix's shared apply body), tu_anchor_series_op_v1 and
// tu_flow_publish_v1/v2 from the migrations before it, checks that they and every function they lean on are at the next15
// final state (fingerprints 'after'), and changes them as below. Nothing is applied.
// r2 (Codex FIX 9): one rule on every server path. A repeat that would go to the trash, or out of it for good, while it holds
// a record (holds() below: a live round row, record note or time block; repeat/stop-day holdsRecord in the app) is stopped
// instead: a delete (r1), 휴지통 비우기, a Flow write, and an 이정표 move that lets go of it.
// r3 (Codex r2 closure): the same rule for tasks (a task a Flow write would trash as its step becomes a repeat again stays,
// the same id; 휴지통 비우기 brings one back), and an 이정표 move never cuts a round of today a record is on.
// r5 (Codex r4 closure): one who deletes deletes only the records they saw (unseen below), and 휴지통 비우기 never takes a
// live task (folderAbove below); both in tu_apply_internal_v1, so no other body changes.
// r6 (Codex r5 closure): rule A on every path that deletes a task through the one unseen statement, seen read from what
// changed after the read (the op receipts too), not from who wrote a row last: a delete a user sends, a Flow plan's 빼기
// (tu_flow_publish_v1/v2) and 휴지통 비우기, which brings back what an older server's delete trashed so.
// P2 (Codex r6 closure): seen is the deleting tab's read: another batch of the same device counts (another tab), and a day row
// the deleting batch took over keeps what it held before (a migrated row the device never received).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const NAME = '20261208150000_flowme_tu_repeat_stop_v1';
const FIX1 = '20261208120000_flowme_tu_fix1_v1';
const root = process.cwd();
const migDir = path.join(root, 'supabase/migrations');
const md5 = s => crypto.createHash('md5').update(s.replace(/\r/g, ''), 'utf8').digest('hex');
const LF = s => s.replace(/\r\n/g, '\n');
const B = String.fromCharCode(92);
const re = /create\s+(?:or\s+replace\s+)?function\s+(flowme_private|public)\.([a-z0-9_]+)\s*\(([^)]*)\)\s*returns[\s\S]*?\bas\s+(\$[a-z_]*\$)([\s\S]*?)\4\s*;/gi;

const latest = new Map();
for (const file of fs.readdirSync(migDir).filter(f => f.endsWith('.sql') && f < NAME).sort()) {
  const text = LF(fs.readFileSync(path.join(migDir, file), 'utf8'));
  for (const m of text.matchAll(re)) latest.set(m[1] + '.' + m[2], { file, full: m[0], tag: m[4], body: m[5] });
}
const def = name => { const d = latest.get('flowme_private.' + name); if (!d) throw Error('missing ' + name); return d; };
const replaceOnce = (s, a, b, label) => {
  const n = s.split(a).length - 1;
  if (n !== 1) throw Error(`${label}: expected one match, found ${n}`);
  return s.replace(a, () => b);
};
const head = d => d.full.slice(0, d.full.indexOf(d.tag));

// The next15 final state (D:\flowme-claude-scratch\next15-int-20261208\fingerprints.txt 'after'; the fix _verify). The guard
// accepts it (or this migration's result) and nothing else. tu_dispatch_stage3 is alarm 02's in-place body (no migration file
// holds its text); the others are read from the migrations and must match.
const SHARED_SIG = 'tu_apply_internal_v1(text,text,boolean)';
const NEXT15 = [
  ['tu_apply_internal_v1', SHARED_SIG, 'f03faa0ea1cd96d8f33e956cabf15b2b'],
  ['tu_apply_v1', 'tu_apply_v1(text,text)', 'b19082f2afa4f844e96fc2b6c1755188'],
  ['tu_apply_v2', 'tu_apply_v2(text,text)', '27af2be32d5309f39ffbf7857aa58ab0'],
  ['tu_time_block_op_v1', 'tu_time_block_op_v1(jsonb,jsonb)', '0b63df1f43d6e8e0f8fbc67cdd440fda'],
  ['tu_operation_internal_v1', 'tu_operation_internal_v1(jsonb,jsonb)', 'df04b02ca482f8f34a9e7a9aa4360e64'],
  ['tu_operation_internal_v2', 'tu_operation_internal_v2(jsonb,jsonb)', 'b4a3b6efce159b007ae2c66178e773f4'],
  ['tu_page_internal_v2', 'tu_page_internal_v2(bigint,bigint,integer,boolean)', 'cb64ad2763a201d3b2f8ba7824e54f60'],
  [null, 'tu_dispatch_stage3(jsonb,jsonb)', '6904f43bf34e4d7805321f6cddec379c'],
];
for (const [name, sig, h] of NEXT15) {
  if (name && md5(def(name).body) !== h) throw Error(`${sig} in the migrations is not the next15 state ${h}: rebase this generator`);
}
if (!fs.readFileSync(path.join(migDir, '20261207110000_flowme_tu_alarm_wire_v1.sql'), 'utf8').includes(NEXT15.at(-1)[2]))
  throw Error('alarm 02 no longer names tu_dispatch_stage3 ' + NEXT15.at(-1)[2]);
const shared = def('tu_apply_internal_v1');
if (shared.file !== FIX1 + '.sql') throw Error('tu_apply_internal_v1 is not the fix\'s body');
// r2: the other functions this step changes, at the next15 state (the fix _verify pins the same).
const MORE = [
  ['tu_anchor_series_op_v1', 'tu_anchor_series_op_v1(jsonb,jsonb)', '86a0d5956d8beb0a868250c433cd27d9'],
  ['tu_flow_publish_v1', 'tu_flow_publish_v1(text,text)', 'b822a4a8ecb0efac2f98649b5a0e68f6'],
  ['tu_flow_publish_v2', 'tu_flow_publish_v2(text,text)', '0b8732d60220da4d560e29013c425b5b'],
];
for (const [name, sig, h] of MORE) if (md5(def(name).body) !== h) throw Error(`${sig} in the migrations is not the next15 state ${h}: rebase this generator`);

// The one record condition: a repeat holds a record when a live round row, record note or time block is on it (the app's
// repeat/stop-day holdsRecord; server/memory-backend repeatHasRecords; the fix's v2 undo rule reads the same three). Every
// place below reads it through this one text. r3 (Codex r2): a task the same way (a live day record, record note or time
// block on it: holdsRecord(ids, rows, 'task')), and on one day when given.
const holds = (id, pad, owner = 'actor', target = 'repeat', day = null) => {
  const [rows, col] = target === 'repeat' ? ['tu_occurrences_v1', 'repeat_id'] : ['tu_day_records_v1', 'task_id'];
  const on = a => (day ? ` and ${a}.day=${day}` : '');
  return `(exists(select 1 from flowme_private.${rows} o where o.owner_id=${owner} and o.${col}=${id}${on('o')} and o.deleted_at is null)
${pad}or exists(select 1 from flowme_private.tu_record_notes_v1 n where n.owner_id=${owner} and n.target_type='${target}' and n.target_id=${id}${on('n')} and n.deleted_at is null)
${pad}or exists(select 1 from flowme_private.tu_time_blocks_v1 k where k.owner_id=${owner} and k.target_type='${target}' and k.target_id=${id}${on('k')} and k.deleted_at is null))`;
};
// r4 (Codex r3): the records of a task's delete are read wherever it reaches: the task and every task under it now, at any
// depth, by the current parent links (휴지통 비우기 takes them all). One recursive statement (the app's taskTree), every
// place below. The trash batches of a Flow plan's write (flow-import): 빼기 (flow-omit-) and a step made a repeat again
// (flow-promote-); a task in one of them is never trashed by the write nor purged while its tree holds a record.
const treeHolds = (id, pad, owner = 'actor') => `exists(with recursive tree(id) as (select ${id}
${pad}    union select u.id from flowme_private.tu_tasks_v1 u join tree on u.parent_id=tree.id where u.owner_id=${owner})
${pad}  select 1 from tree where ${holds('tree.id', pad + '    ', owner, 'task')})`;
const FLOW_BATCHES = ['flow-omit-', 'flow-promote-'];
const flowBatch = col => `(${FLOW_BATCHES.map(b => `${col} like '${b}%'`).join(' or ')})`;
// r5 rule A (Codex r4): one who deletes deletes only the records they saw. Anywhere a delete reaches (the roots and every
// task under them now, at any depth, through a task already in the trash too: as far as 휴지통 비우기 reaches), something
// another device wrote after the read the delete was sent from: a record note, time block or day record, or a task made or
// changed there (a mark on its fields). One statement, read by every delete a user sends; the app's unseenRecord
// (server/unseen-record.ts). A writer with no device on it counts (IS DISTINCT FROM, as the app's !==).
// r6 (Codex r5): seen is read from what changed after the read, not from who wrote a row last: an op another device sent
// after the read that wrote there (its receipt in tu_ops_v1: on a task of the tree, or a time block put on one) counts too, so
// a row the deleting device took over later (a timer start on another device's minutes) still holds what it had not read.
// Every path that deletes a task reads this one statement: a delete a user sends, a Flow plan's 빼기 (tu_flow_publish_v1/v2,
// the request's read, every writer but the Flow) and 휴지통 비우기 (an older server's delete, read from its receipt).
// P2 (Codex r6 closure): the read is the deleting tab's, not its device's. With the batch that sent the delete and a read
// (base > 0; null for a Flow write, every writer but the Flow, and for a reopen, the resolve's read: the device's, as before;
// base 0, an undo of a create, reads nothing and its device made the task), an op of the same device in another batch after
// the read counts too (another tab of that device: one device id, one local database, its own read); the deleting batch's own
// ops are the tab's own. And a day row
// the deleting batch took over (its record.put; the receipt's effect: ver and dev of the row it found, later: the later days'
// [day, amount, percent, version, record version]) holds what it held before: a version after the read by another writer, or
// one no op of that batch wrote (a migrated row the device never received has no receipt), counts as not seen.
const unseen = (roots, read, device, batch, pad) => `exists(with recursive tree(id) as (${roots}
${pad}    union select u.id from flowme_private.tu_tasks_v1 u join tree on u.parent_id=tree.id where u.owner_id=actor)
${pad}  select 1 from tree where exists(select 1 from flowme_private.tu_tasks_v1 w cross join lateral pg_catalog.jsonb_each(w.groups) g
${pad}      where w.owner_id=actor and w.id=tree.id and (g.value->>'s')::bigint>${read} and g.value->>'d' is distinct from ${device})
${pad}    or exists(select 1 from flowme_private.tu_day_records_v1 o where o.owner_id=actor and o.task_id=tree.id and o.deleted_at is null
${pad}      and o.seq>${read} and o.device_id is distinct from ${device})
${pad}    or exists(select 1 from flowme_private.tu_record_notes_v1 n where n.owner_id=actor and n.target_type='task' and n.target_id=tree.id and n.deleted_at is null
${pad}      and n.seq>${read} and n.device_id is distinct from ${device})
${pad}    or exists(select 1 from flowme_private.tu_time_blocks_v1 k where k.owner_id=actor and k.target_type='task' and k.target_id=tree.id and k.deleted_at is null
${pad}      and k.seq>${read} and k.device_id is distinct from ${device})
${pad}    or exists(select 1 from flowme_private.tu_ops_v1 rc where rc.owner_id=actor and rc.seq>${read}
${pad}      and rc.result in ('applied','conflict','revived') and (rc.entity_id=tree.id or rc.kind='block.put' and rc.payload->>'targetId'=tree.id)
${pad}      and (rc.device_id is distinct from ${device} or ${batch} is not null and ${read}>0 and rc.batch_id is distinct from ${batch}
${pad}        or rc.kind='record.put' and ((rc.effect->>'ver')::bigint>${read} and rc.effect->>'dev' is distinct from ${device}
${pad}          or exists(select 1 from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(rc.effect->'later')='array' then rc.effect->'later' else '[]'::jsonb end) l(v)
${pad}            where (l.v->>3)::bigint>${read} and not exists(select 1 from flowme_private.tu_ops_v1 b where b.owner_id=actor and b.seq=(l.v->>3)::bigint
${pad}              and b.result in ('applied','conflict','revived') and b.device_id is not distinct from ${device} and (${batch} is null or ${read}=0 or b.batch_id=${batch})))))))`;
// r5 rule B: the folder a task stands in, read from it or the first task above it with one (a sub-task has none of its own),
// while that folder is live; else null. The app's liveFolderAbove (server/memory-backend.ts).
const folderAbove = (id, pad) => `(select case when exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=top.folder_id and f.deleted_at is null) then top.folder_id end
${pad}  from (with recursive up(id,parent_id,folder_id,depth) as (select x.id,x.parent_id,x.folder_id,1 from flowme_private.tu_tasks_v1 x where x.owner_id=actor and x.id=${id}
${pad}      union all select x.id,x.parent_id,x.folder_id,up.depth+1 from flowme_private.tu_tasks_v1 x join up on x.id=up.parent_id
${pad}        where x.owner_id=actor and up.folder_id is null and up.depth<64)
${pad}    select up.folder_id from up where up.folder_id is not null order by up.depth limit 1) top)`;
const mark = v => `flowme_private.tu_operation_internal_${v}(run_op, pg_catalog.jsonb_build_object(
              's', current_seq, 't', least((op->'at')::bigint, now_ms), 'd', batch->>'deviceId'));`;
const OP_BEFORE = `          if with_series then
            outcome := flowme_private.tu_operation_internal_v2(op, pg_catalog.jsonb_build_object(
              's', current_seq, 't', least((op->'at')::bigint, now_ms), 'd', batch->>'deviceId'));
          else
            outcome := flowme_private.tu_operation_internal_v1(op, pg_catalog.jsonb_build_object(
              's', current_seq, 't', least((op->'at')::bigint, now_ms), 'd', batch->>'deviceId'));
          end if;
`;
const OP_AFTER = `          -- 20261208150000 r2 (Codex FIX 9 P1-2): a repeat op sent with an older version (base) is refused when the repeat
          -- changed since and not by this device, a write with no device on it (a Flow write, an import) too: the dispatcher
          -- compares the writer with <>, which a missing one passes. As guarded in stage3Decision (model/stage3-decision.ts),
          -- after its noop cases. Read before the delete below, so a stale delete is refused, not stopped.
          if op->>'kind' like 'repeat.%' and flowme_private.tu_uint_internal_v1(op->'base')
             and exists(select 1 from flowme_private.tu_repeats_v1 r where r.owner_id=actor and r.id=op->>'id'
               and not (op->>'kind'='repeat.delete' and r.deleted_at is not null) and not (op->>'kind'='repeat.restore' and r.deleted_at is null)
               and r.seq>(op->>'base')::bigint and r.groups#>>'{change,d}' is distinct from batch->>'deviceId') then
            raise exception using errcode='TU001',message='exists';
          end if;
          -- 20261208150000 r2 (Codex FIX 9 P0-2): 휴지통 비우기 never takes a repeat holding a record. Before the purge runs
          -- (its function unchanged), a trashed repeat it would take (deleted over 30 days ago) that holds one (an older server
          -- or app put it there) comes back stopped from the day it was deleted (Seoul; its start at the latest; an earlier stop
          -- stays), out of a folder that is not live, each with its own seq; the purge then says applied. Mirrors purgeExpired
          -- in lib/flow/task-unit/server/memory-backend.ts.
          purge_kept := false;
          if op->>'kind'='trash.purge' and op->>'id'='account' and flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at']) then
            for kept in select r.id,greatest(r.start_date,(r.deleted_at at time zone 'Asia/Seoul')::date) as day
                from flowme_private.tu_repeats_v1 r
                where r.owner_id=actor and r.deleted_at<pg_catalog.now()-interval '30 days'
                  and ${holds('r.id', '                    ')}
                order by r.id collate pg_catalog."C" loop
              current_seq := current_seq + 1;
              update flowme_private.tu_repeats_v1 r set deleted_at=null,delete_batch=null,
                stopped_on=case when r.stopped_on<=kept.day then r.stopped_on else kept.day end,seq=current_seq,updated_at=pg_catalog.now(),
                folder_id=case when exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=r.folder_id and f.deleted_at is null) then r.folder_id end
                where r.owner_id=actor and r.id=kept.id;
              purge_kept := true;
            end loop;
            -- r3 (Codex r2 P0), r4 (Codex r3): the same for a task a Flow plan sent to the trash (${FLOW_BATCHES.join(', ')})
            -- while its tree (it and every task under it now, at any depth: as far as the purge reaches) held a record (an
            -- older server did so): it comes back live, the same id, out of a folder that is not live, each with its own seq.
            -- r6 (Codex r5): and one a delete sent to the trash past what another device wrote in its tree after the delete's
            -- read, as an older server's delete did (rule A's one statement, read from the delete's receipt: 할 일 지우기 and the
            -- folder's '할 일도 같이 지우기' by its batch, with the read it was sent from; 충돌 사본 되돌리기 by the copy's
            -- resolve, undone by the reopen whose op id is the copy's batch, with the resolve's read).
            for kept in select t.id from flowme_private.tu_tasks_v1 t
                where t.owner_id=actor and t.deleted_at<pg_catalog.now()-interval '30 days'
                  and (${flowBatch('t.delete_batch')} and ${treeHolds('t.id', '                    ')}
                    or exists(select 1 from flowme_private.tu_ops_v1 d where d.owner_id=actor and d.result='applied'
                      and (d.kind in ('task.delete','folder.delete') and d.payload->>'deleteBatch'=t.delete_batch
                        or d.kind='conflict.resolve' and d.effect->>'undone_by'=t.delete_batch and d.effect->>'copyId'=t.id)
                      and ${unseen('select t.id', `(case when d.kind='conflict.resolve' then d.effect->>'s' else d.payload->>'base' end)::bigint`, 'd.device_id',
                        `(case when d.kind<>'conflict.resolve' then d.batch_id end)`,
                        '                      ')}))
                order by t.id collate pg_catalog."C" loop
              current_seq := current_seq + 1;
              update flowme_private.tu_tasks_v1 t set deleted_at=null,delete_batch=null,seq=current_seq,updated_at=pg_catalog.now(),
                folder_id=case when exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=t.folder_id and f.deleted_at is null) then t.folder_id end
                where t.owner_id=actor and t.id=kept.id;
              purge_kept := true;
            end loop;
            -- r5 rule B (Codex r4): 휴지통 비우기 never takes a live task. The purge takes a task deleted over 30 days ago and
            -- what is under it (the foreign key); a live one there (a sub-task that came after its parent's delete, or one an
            -- older rule left) comes off the task above it first, into the folder it stood in (the folder of it or the first
            -- task above it with one, while live), each with its own seq. The rest goes as before. Mirrors purgeExpired.
            for kept in with recursive doomed(id) as (
                  select d.id from flowme_private.tu_tasks_v1 d where d.owner_id=actor and d.deleted_at<pg_catalog.now()-interval '30 days'
                  union select u.id from flowme_private.tu_tasks_v1 u join doomed on u.parent_id=doomed.id where u.owner_id=actor and u.deleted_at is not null)
                select t.id,${folderAbove('t.id', '                  ')} as folder
                from flowme_private.tu_tasks_v1 t join doomed on t.parent_id=doomed.id
                where t.owner_id=actor and t.deleted_at is null
                order by t.id collate pg_catalog."C" loop
              current_seq := current_seq + 1;
              update flowme_private.tu_tasks_v1 t set parent_id=null,folder_id=kept.folder,seq=current_seq,updated_at=pg_catalog.now(),
                groups=t.groups||pg_catalog.jsonb_build_object('parent',m.mark,'folder',m.mark)
                from (select pg_catalog.jsonb_build_object('s',current_seq,'t',least((op->'at')::bigint, now_ms),'d',batch->>'deviceId') as mark) m
                where t.owner_id=actor and t.id=kept.id;
              purge_kept := true;
            end loop;
          end if;
          -- 20261208150000 (반복 지울지 멈출지, 12/8): a repeat.delete is decided with what the repeat holds when it is applied,
          -- not with what the sending device read. A live repeat holding a record (a round row, a record note or a time block,
          -- any day, from any device) is stopped from the command's day (Seoul; its start at the latest) instead of going to the
          -- trash, so 휴지통 비우기 never takes a record with it. The op runs as that repeat.stop (same opId, id, at and base);
          -- its receipt keeps the op as sent and says 'stopped'. Every app's delete reads so, an older one's too. A delete of
          -- another shape is not read here (the dispatcher refuses it as before). Mirrors stage3Decision in
          -- lib/flow/task-unit/model/stage3-decision.ts (repeat/stop-day.ts).
          run_op := op;
          stop_day := null;
          if op->>'kind'='repeat.delete'
             and flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at','base','deleteBatch'])
             and flowme_private.tu_text_internal_v1(op->'id',1,160) and flowme_private.tu_uint_internal_v1(op->'base')
             and flowme_private.tu_text_internal_v1(op->'deleteBatch',1,160) then
            select greatest(r.start_date,(pg_catalog.to_timestamp(least((op->'at')::bigint, now_ms)::double precision / 1000) at time zone 'Asia/Seoul')::date)
              into stop_day from flowme_private.tu_repeats_v1 r
              where r.owner_id=actor and r.id=op->>'id' and r.deleted_at is null
                and ${holds('r.id', '                  ')};
            if stop_day is not null then
              run_op := pg_catalog.jsonb_build_object('opId',op->'opId','kind','repeat.stop','id',op->'id','at',op->'at','base',op->'base',
                'day',pg_catalog.to_char(stop_day,'YYYY-MM-DD'));
            end if;
          end if;
          -- r5 rule B (Codex r4): a task in the trash takes no new task under it (휴지통 비우기 would take it along). A move
          -- under one is refused; a put under one goes in at the top, in the folder that task stood in while live. The op runs
          -- so; its receipt keeps the op as sent. Mirrors operation in lib/flow/task-unit/server/memory-backend.ts.
          if op->>'kind'='task.set' and op->>'group'='parent'
             and exists(select 1 from flowme_private.tu_tasks_v1 d where d.owner_id=actor and d.id=op#>>'{value,parent_id}' and d.deleted_at is not null) then
            raise exception using errcode='TU001',message='parent-missing';
          end if;
          if op->>'kind'='task.put' and pg_catalog.jsonb_typeof(op->'row')='object'
             and exists(select 1 from flowme_private.tu_tasks_v1 d where d.owner_id=actor and d.id=op#>>'{row,parent_id}' and d.deleted_at is not null) then
            run_op := pg_catalog.jsonb_set(op,'{row}',(op->'row')||pg_catalog.jsonb_build_object('parent_id',null,
              'folder_id',${folderAbove(`op#>>'{row,parent_id}'`, '                ')}));
          end if;
          -- r5 rule A (Codex r4): one who deletes deletes only the records they saw. Every delete a user sends, 할 일 지우기
          -- (v1 and v2 alike; its base), 폴더의 '할 일도 같이 지우기' (its base; the folder's live tasks) and 충돌 사본 되돌리기
          -- (the read of the resolve that made the copy), is kept whole (kept-other) when, anywhere it reaches, another
          -- device wrote something after that read (the one statement above). Mirrors keptByRecords (memory-backend.ts).
          if op->>'kind'='task.delete' and flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at','base','deleteBatch'])
               and flowme_private.tu_uint_internal_v1(op->'base') and flowme_private.tu_text_internal_v1(op->'deleteBatch',1,160)
               and exists(select 1 from flowme_private.tu_tasks_v1 d where d.owner_id=actor and d.id=op->>'id' and d.deleted_at is null)
               and ${unseen(`select op->>'id'`, `(op->>'base')::bigint`, `batch->>'deviceId'`, `batch->>'batchId'`, '               ')}
             or op->>'kind'='folder.delete' and flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at','base','withTasks','deleteBatch'])
               and flowme_private.tu_uint_internal_v1(op->'base') and op->'withTasks'='true'::jsonb and flowme_private.tu_text_internal_v1(op->'deleteBatch',1,160)
               and exists(select 1 from flowme_private.tu_folders_v1 d where d.owner_id=actor and d.id=op->>'id' and d.deleted_at is null)
               and ${unseen(`select d.id from flowme_private.tu_tasks_v1 d where d.owner_id=actor and d.folder_id=op->>'id' and d.deleted_at is null`,
                 `(op->>'base')::bigint`, `batch->>'deviceId'`, `batch->>'batchId'`, '               ')}
             or op->>'kind'='conflict.reopen' and flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at','undoOf'])
               and exists(select 1 from flowme_private.tu_ops_v1 p
                 join flowme_private.tu_tasks_v1 d on d.owner_id=actor and d.id=p.effect->>'copyId' and d.deleted_at is null
                 join flowme_private.tu_tasks_v1 e on e.owner_id=actor and e.id=p.effect#>>'{before,entity_id}'
                 where p.owner_id=actor and p.op_id=op->>'undoOf' and p.kind='conflict.resolve' and p.entity_id=op->>'id' and p.result='applied'
                   and p.device_id=batch->>'deviceId' and p.epoch=account.epoch and not (p.effect ? 'undone_by')
                   and ${unseen(`select p.effect->>'copyId'`, `(p.effect->>'s')::bigint`, `batch->>'deviceId'`, 'null::text', '                   ')}) then
            outcome := '{"result":"kept-other"}'::jsonb;
          -- 20261208150000: an undo never takes a repeat to the trash while it holds a record: one its command made (Codex r1
          -- FIX 1, read by tu_operation_internal_v2 only until now, so v1 reads it here too) or brought back from the trash.
          -- Nothing changes (kept-other). Mirrors keptByRecords in lib/flow/task-unit/server/memory-backend.ts.
          elsif op->>'kind'='stage3.undo' and flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at','undoOf'])
             and exists(select 1 from flowme_private.tu_ops_v1 p
              cross join lateral pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(p.effect->'stage3')='array' then p.effect->'stage3' else '[]'::jsonb end) e(entry)
              where p.owner_id=actor and p.op_id=op->>'undoOf' and p.entity_id=op->>'id' and p.device_id=batch->>'deviceId'
                and p.result='applied' and not (p.effect ? 'undone_by') and e.entry->>'kind'='repeat'
                and (e.entry->'before'='null'::jsonb or e.entry->'before'->>'deleted_at' is not null)
                and ${holds(`e.entry->>'key'`, '                  ')}) then
            outcome := '{"result":"kept-other"}'::jsonb;
          elsif with_series then
            outcome := ${mark('v2')}
          else
            outcome := ${mark('v1')}
          end if;
`;
const EFFECT_BEFORE = `          effect_value := outcome->'effect';
`;
const EFFECT_AFTER = `          effect_value := outcome->'effect';
          -- 20261208150000: a delete the server stopped instead says so in its receipt (stopped: the day it stops from).
          if stop_day is not null and result_name='applied' then
            effect_value := effect_value || pg_catalog.jsonb_build_object('stopped',pg_catalog.to_char(stop_day,'YYYY-MM-DD'));
          end if;
          -- 20261208150000 r2: a 휴지통 비우기 that kept a repeat (above) changed the account even when nothing else went.
          if purge_kept and result_name='noop' then
            result_name := 'applied';
          end if;
`;
const DECLARE_BEFORE = '  phase3_compound boolean;\n  series_unknown boolean;\n';
const DECLARE_AFTER = DECLARE_BEFORE + '  run_op jsonb;\n  stop_day date;\n  kept record;\n  purge_kept boolean;\n';
// r3 (Codex r2 P1): after the command check of 규칙 10 (series_unknown), one more of the same kind.
const SERIES_BEFORE = `            and not exists(select 1 from pg_catalog.jsonb_array_elements(command->'ops') x where x->>'kind' like 'series.%' and x->>'id'=s.id));
      end if;
`;
const SERIES_AFTER = SERIES_BEFORE + `      -- 20261208150000 r3 (Codex r2 P1): nor does an 이정표 move cut a round of today a record is on. A command that stops a
      -- live series' projection on or before today (Seoul) and lets go of it in a series.put of the same command, while one
      -- of the series' repeats (its ext.past list and that projection) holds a record on today, comes from a device that had
      -- not read that record (reading it, the move stops it tomorrow: compute/anchor-series-rule cutDay): refused whole, as
      -- above. Mirrors seriesCutsToday in lib/flow/task-unit/server/memory-backend.ts.
      if with_series and not series_unknown then
        series_unknown:=exists(select 1 from pg_catalog.jsonb_array_elements(command->'ops') q
          join flowme_private.tu_anchor_series_v1 s on s.owner_id=actor and s.projection_id=q->>'id' and s.deleted_at is null
          cross join lateral (select (pg_catalog.now() at time zone 'Asia/Seoul')::date as today) d
          where q->>'kind'='repeat.stop' and (q->>'day') collate pg_catalog."C"<=pg_catalog.to_char(d.today,'YYYY-MM-DD')
            and not exists(select 1 from flowme_private.tu_ops_v1 o where o.owner_id=actor and o.op_id=q->>'opId')
            and exists(select 1 from pg_catalog.jsonb_array_elements(command->'ops') x where x->>'kind'='series.put' and x->>'id'=s.id
              and x#>>'{row,projection_id}' is distinct from s.projection_id)
            and exists(select 1 from (select s.projection_id as id union select e.id from pg_catalog.jsonb_array_elements_text(
                case when pg_catalog.jsonb_typeof(s.ext->'past')='array' then s.ext->'past' else '[]'::jsonb end) e(id)) h
              where ${holds('h.id', '                ', 'actor', 'repeat', 'd.today')}));
      end if;
`;
const body = replaceOnce(replaceOnce(replaceOnce(replaceOnce(shared.body, DECLARE_BEFORE, DECLARE_AFTER, 'declare'),
  SERIES_BEFORE, SERIES_AFTER, 'series cut'), OP_BEFORE, OP_AFTER, 'operation'), EFFECT_BEFORE, EFFECT_AFTER, 'effect');
const sharedSql = head(shared) + shared.tag + body + shared.tag + ';';

// r2 P1-1 (Codex FIX 9): an 이정표 move that lets go of a projection holding a record keeps it live and in the series' past
// list (the app's reproject); one that does not (a writer that had not read the record) is refused whole.
const anchor = def('tu_anchor_series_op_v1');
const ANCHOR_BEFORE = `  -- another device's records (the app stops such a repeat instead, compute/anchor-series-rule.ts).
  if had_prior and prior.projection_id is not null and prior.projection_id is distinct from n_projection
     and exists(select 1 from flowme_private.tu_repeats_v1 p where p.owner_id=actor and p.id=prior.projection_id and p.deleted_at is not null)
     and ${holds('prior.projection_id', '       ')} then
`;
const ANCHOR_AFTER = `  -- another device's records (the app stops such a repeat instead, compute/anchor-series-rule.ts).
  -- 20261208150000 r2 (Codex FIX 9 P1-1): nor a live one holding a record that the put leaves out of the series' past list
  -- (ext.past), as a writer that had not read the record sends it. The command fails whole; the device reads the records and
  -- places it again. Mirrors anchorSeriesDecision in lib/flow/task-unit/model/anchor-series-ops.ts.
  if had_prior and prior.projection_id is not null and prior.projection_id is distinct from n_projection
     and exists(select 1 from flowme_private.tu_repeats_v1 p where p.owner_id=actor and p.id=prior.projection_id
       and (p.deleted_at is not null or not (case when jsonb_typeof(r#>'{ext,past}')='array' then (r#>'{ext,past}') ? prior.projection_id else false end)))
     and ${holds('prior.projection_id', '       ')} then
`;
const anchorBody = replaceOnce(anchor.body, ANCHOR_BEFORE, ANCHOR_AFTER, 'anchor series');

// r2 P0-1 (Codex FIX 9): a Flow plan's write that sends a live repeat holding a record to the trash (a 기준 날 change that
// leaves its step no day, planned from a read without recordHolders) stops it from today instead, before the rows go in.
const REPEATS_INSERT = ' insert into flowme_private.tu_repeats_v1(';
const PUBLISH_KEEP = ` -- 20261208150000 r2 (Codex FIX 9 P0-1): a plan that sends a live repeat holding a record to the trash (a 기준 날 change
 -- that leaves its step no day, planned from a read without recordHolders) has it stopped from today instead (Seoul; its
 -- start at the latest; an earlier stop stays). Mirrors commitFlow in lib/flow/task-unit/server/memory-backend.ts.
 if jsonb_typeof(data_rows->'repeats')='array' then
  data_rows:=jsonb_set(data_rows,'{repeats}',(select coalesce(jsonb_agg(case when held.day is null then x.v
    else x.v||'{"deleted_at":null,"delete_batch":null}'::jsonb||jsonb_build_object('stopped_on',
      case when (x.v->>'stopped_on')::date<=held.day then x.v->'stopped_on' else to_jsonb(to_char(held.day,'YYYY-MM-DD')) end) end order by x.n),'[]'::jsonb)
   from jsonb_array_elements(data_rows->'repeats') with ordinality x(v,n)
   left join lateral (select greatest((x.v->>'start_date')::date,(now() at time zone 'Asia/Seoul')::date) as day
     where x.v->>'deleted_at' is not null
       and exists(select 1 from flowme_private.tu_repeats_v1 b where b.owner_id=actor and b.id=x.v->>'id' and b.deleted_at is null)
       and ${holds(`x.v->>'id'`, '       ')}) held on true));
 end if;
`;
// r3 (Codex r2 P0): one record rule for repeats and tasks. The same write keeps a task its step's new repeat would trash
// while it or one under it holds a record, before the tasks go in.
const TASKS_INSERT = ' insert into flowme_private.tu_tasks_v1(';
const PUBLISH_TASK_KEEP = ` -- 20261208150000 r3 (Codex r2 P0), r4 (Codex r3): one record rule for repeats and tasks. A plan that sends a live task
 -- to the trash (${FLOW_BATCHES.join(', ')}: 빼기, or its step made a repeat again; planned from a read without
 -- recordHolders) keeps it live, the same id, while its tree (it and every task under it now, at any depth) holds a record
 -- (a live day record, record note or time block). Mirrors commitFlow in lib/flow/task-unit/server/memory-backend.ts.
 -- r6 (Codex r5): or while rule A's one statement finds something written in its tree after the read the request was sent
 -- from (the plan's read: the import row's seq when the 기준 날 choice opened) by any writer but the Flow, a mark on a
 -- task's memo or a task made under it included.
 if jsonb_typeof(data_rows->'tasks')='array' then
  data_rows:=jsonb_set(data_rows,'{tasks}',(select coalesce(jsonb_agg(case when held.id is null then x.v
    else x.v||'{"deleted_at":null,"delete_batch":null}'::jsonb end order by x.n),'[]'::jsonb)
   from jsonb_array_elements(data_rows->'tasks') with ordinality x(v,n)
   left join lateral (select x.v->>'id' as id
     where x.v->>'deleted_at' is not null and ${flowBatch(`x.v->>'delete_batch'`)}
       and exists(select 1 from flowme_private.tu_tasks_v1 b where b.owner_id=actor and b.id=x.v->>'id' and b.deleted_at is null)
       and (${treeHolds(`x.v->>'id'`, '         ')}
         or p->>'read' is not null and ${unseen(`select x.v->>'id'`, `(p->>'read')::bigint`, `'flow'`, 'null::text', '         ')})) held on true));
 end if;
`;
const publish = ['tu_flow_publish_v1', 'tu_flow_publish_v2'].map(name => {
  const d = def(name);
  return { d, body: replaceOnce(replaceOnce(d.body, TASKS_INSERT, PUBLISH_TASK_KEEP + TASKS_INSERT, name + ' tasks'), REPEATS_INSERT, PUBLISH_KEEP + REPEATS_INSERT, name) };
});

// signature, md5 before (next15 state), md5 after. These four bodies change; the rest is pinned unchanged.
const fns = [{ sig: SHARED_SIG, from: shared.file, base: NEXT15[0][2], applied: md5(body) },
  { sig: MORE[0][1], from: anchor.file, base: MORE[0][2], applied: md5(anchorBody) },
  ...publish.map((p, i) => ({ sig: MORE[i + 1][1], from: p.d.file, base: MORE[i + 1][2], applied: md5(p.body) }))];
const pins = NEXT15.slice(1).map(([, sig, h]) => ({ sig, base: h, applied: h }));
const all = [...fns, ...pins];
const sql = (d, b) => head(d) + d.tag + b + d.tag + ';';
const ANCHOR_REVOKE = `revoke all on function flowme_private.${MORE[0][1]} from public,anon,authenticated,service_role;`;
const upBodies = `${sharedSql}
revoke all on function flowme_private.${SHARED_SIG} from public,anon,authenticated,service_role;

${sql(anchor, anchorBody)}
${ANCHOR_REVOKE}

${publish.map(p => sql(p.d, p.body)).join('\n\n')}
`;
const downBodies = `${shared.full}
revoke all on function flowme_private.${SHARED_SIG} from public,anon,authenticated,service_role;

${anchor.full}
${ANCHOR_REVOKE}

${publish.map(p => p.d.full).join('\n\n')}
`;
const q = x => (x === null ? 'null::text' : `'${x}'`);
const md5q = `md5(replace(p.prosrc,E'${B}r',''))`;
const guard = (rows, label) => `do $guard$
declare r record; got text;
begin
  for r in select * from (values
${rows.map(([s, a, b], i) => `      ('${s}',${q(a)},${q(b)})${i < rows.length - 1 ? ',' : ''}`).join('\n')}
    ) v(signature,base_md5,applied_md5) loop
    select ${md5q} into got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if got is distinct from r.base_md5 and got is distinct from r.applied_md5 then
      raise exception '${label} % expected % or % got %',r.signature,r.base_md5,r.applied_md5,got;
    end if;
  end loop;
  if to_regclass('flowme_private.tu_record_notes_v1') is null or to_regclass('flowme_private.tu_time_blocks_v1') is null
     or to_regclass('flowme_private.tu_anchor_series_v1') is null then
    raise exception '${label} a table this reads is missing (record notes, time blocks or item 6)';
  end if;
end;
$guard$;`;
const after = (want, label) => `do $after$
declare got text;
begin
${want.map(([sig, h]) => `  select ${md5q} into got from pg_proc p where p.oid=to_regprocedure('flowme_private.${sig}');
  if got is distinct from ${q(h)} then raise exception '${label} ${sig} got %',got; end if;`).join('\n')}
end;
$after$;`;
const OWNERS = `do $owner$
begin
  if (select count(distinct p.proowner) from pg_proc p where p.oid in (to_regprocedure('flowme_private.${SHARED_SIG}'),
      to_regprocedure('flowme_private.tu_apply_v1(text,text)'),to_regprocedure('flowme_private.tu_apply_v2(text,text)')))<>1 then
    raise exception 'APPLY_OWNER_DIFFERS: tu_apply_v1, tu_apply_v2 and ${SHARED_SIG} need one owner';
  end if;
end;
$owner$;`;

const migration = `-- 반복 지울지 멈출지 (12/8): the server decides a repeat.delete when it applies it. The step after the next15 SQL line:
--   alarm 00 → 01 → 02 → item 6 → fix (${FIX1}, then its _verify) → this → this _verify.
-- Not applied by this change: the operator backs up, applies, then runs supabase/operator/${NAME}_verify.sql (the final
-- state of the line and this together; the fix _verify stops with NOT_APPLIED on tu_apply_internal_v1 once this is applied:
-- this _verify replaces it). Generated by supabase/generators/20261208150000_repeat_stop.mjs.
--   tu_apply_internal_v1 (the one body of tu_apply_v1 and tu_apply_v2), three places:
--     1. A repeat.delete of a live repeat holding a record (a live round row, record note or time block, any day, from any
--        device) runs as a repeat.stop from the command's day (Seoul; the repeat's start at the latest), with the same opId,
--        id, at and base; one holding none goes to the trash as before. The receipt keeps the op as sent (a replay compares
--        it) and its effect gets 'stopped' (the day). The undo of such a receipt clears the stop (the stage3 entry, as a stop).
--        So whatever a device read (an open confirmation, an offline queue, an older app), no record goes to the trash
--        with its repeat, and 휴지통 비우기 (tu_purge_stage3) never reaches it; the note prune trigger
--        (tu_prune_repeat_notes_v2) runs only when a repeat row is purged, which a stopped repeat never is.
--     2. A stage3.undo never trashes a repeat holding a record: one its command made (the item 6 r1 FIX 1 rule, until now in
--        tu_operation_internal_v2 only, so v1 reads it too) or brought back from the trash. kept-other, nothing changes.
--     3. The receipt mark of 1.
--   Mirrors stage3Decision (model/stage3-decision.ts) and keptByRecords (server/memory-backend.ts).
-- r2 (Codex FIX 9): one rule on every server path. A repeat that would go to the trash, or out of it for good, while it
-- holds a record (a live round row, record note or time block: one condition text, the same in every place below; the
-- app's repeat/stop-day holdsRecord) is stopped instead:
--     4. tu_apply_internal_v1, 휴지통 비우기 (trash.purge): before the purge runs, a trashed repeat it would take that holds a
--        record (an older server or app put it there) comes back stopped from the Seoul day it was deleted (its start at
--        the latest), out of a folder that is not live, each with its own seq. The purge function itself is unchanged.
--     5. tu_apply_internal_v1, every repeat op with a base: refused ('exists') when the repeat changed after that version and
--        not by this device, a write with no device too (IS DISTINCT FROM; the dispatcher's <> lets a missing one pass),
--        before the delete is read, as the app's guarded rule.
--     6. tu_flow_publish_v1 / v2 (the Flow write): a plan row that sends a live repeat holding a record to the trash (a 기준
--        날 change leaving its step no day, from a read without recordHolders) is written stopped from today instead.
--     7. tu_anchor_series_op_v1: a series.put that lets go of a projection holding a record is refused whole unless that
--        repeat stays live and in the put's ext.past (a writer that had not read the record); before, only a deleted one.
-- r3 (Codex r2 closure): one record rule for repeats and tasks. A server recompute that would trash or purge a repeat or a
-- task while it (or one under it) holds a record keeps it: a repeat stops, a task stays with its id. A task's records are a
-- live day record, record note or time block on it (the app's holdsRecord(ids, rows, 'task')).
--     8. tu_flow_publish_v1 / v2: a plan row that sends a live task to the trash (${FLOW_BATCHES.join(', ')}: 빼기, or its
--        step made a repeat again; from a read without recordHolders) is written live, the same id, while its tree holds
--        a record.
--     9. tu_apply_internal_v1, 휴지통 비우기: such a task already in the trash (an older server put it there) comes back live,
--        the same id, out of a folder that is not live, each with its own seq.
--   r4 (Codex r3): a task's tree is the task and every task under it now, at any depth, by the current parent links: as far
--   as its trash and 휴지통 비우기 reach. One recursive statement reads it in 8, 9 and the verify.
--    10. tu_apply_internal_v1, the 규칙 10 command check: a command that stops a live series' projection on or before today
--        (Seoul) and lets go of it in a series.put, while one of the series' repeats holds a record on today, is refused
--        whole (a writer that had not read that record; with it, the move stops the repeat tomorrow).
-- r5 (Codex r4): two rules close the record losses older than this step, in tu_apply_internal_v1 too.
--    11. A. One who deletes deletes only the records they saw: a task.delete (v1 and v2 alike), a folder.delete withTasks
--        and a conflict.reopen (the copy a resolve made) is kept whole (kept-other) when, anywhere it reaches (its tasks
--        and every task under them now, at any depth, through a task already in the trash too), another device wrote a
--        record note, time block, day record or task (a mark on its fields) after the read it was sent from (its base; for
--        a reopen, the resolve). One statement; v2's own narrower check (tu_operation_internal_v2) stays as it is.
--    12. B. 휴지통 비우기 never takes a live task: before the purge runs, a live task under a task it takes comes off it,
--        into the folder it stood in (while live), each with its own seq. A task.put under a task in the trash goes in at
--        the top, in that folder (the receipt keeps the op as sent); a task.set parent onto one is refused (parent-missing).
-- r6 (Codex r5): rule A on every path that deletes a task, through the one statement of 11.
--    13. Seen is read from what changed after the read, not from who wrote a row last: an op another device sent after the
--        read that wrote in the tree (its receipt in tu_ops_v1) counts too, so a row the deleting device took over later (a
--        timer start on another device's minutes) still holds what it had not read.
--    14. tu_flow_publish_v1 / v2: a plan row 8 would write to the trash stays live, the same id, also while that statement
--        finds something written in its tree after the plan's read (the import row's seq the request was sent from) by any
--        writer but the Flow (a mark on a task's memo, a task made under it).
--    15. tu_apply_internal_v1, 휴지통 비우기: a task a delete sent to the trash past what another device wrote in its tree
--        after the delete's read (an older server's 할 일 지우기, '할 일도 같이 지우기' or 사본 되돌리기; read from its receipt)
--        comes back live as in 9.
-- P2 (Codex r6 closure): the read of 11, 13 and 15 is the deleting tab's, not its device's.
--    16. With a read (base > 0), an op of the same device in another batch after it counts too (another tab: one device id,
--        one local database, its own read); the deleting batch's own ops are the tab's own (15: the delete's batch). A
--        delete with base 0 (an undo of a create), a reopen (the resolve's read) and 14 (every writer but the Flow) keep
--        the device's. A day row the deleting batch's record.put took over holds what it held
--        before (its receipt's ver, dev and later): a version after the read by another writer, or one no op of that batch
--        wrote (a migrated row the device never received), counts.
-- Order: after the fix (the guard expects the next15 final state below) and before the app that sends 반복 지우기 for 묶음
-- 빼기 / 폴더 지우기 (an app from before this sends repeat.stop there itself; that still works). An app with this rule that
-- meets a server without it trashes a repeat holding another device's record (as before item 6).
-- Changes no other function: tu_dispatch_stage3 (alarm 02, in place), tu_operation_internal_v1/v2, the purge function and
-- the triggers stay as they are (pinned below unchanged). Owners and ACLs of the replaced functions stay as they are.
-- md5 of prosrc (\\r removed): next15 state → after
${all.map(f => `--   ${f.sig.padEnd(52)} ${f.base}  →  ${f.applied}${f.from ? `  (${f.from})` : ''}`).join('\n')}
-- Rollback: supabase/rollback/${NAME}.sql (no row depends on it; repeats stopped by it stay stopped). Reverse order: this →
-- the fix rollback (it stops with BASE_CHANGED while this is applied) → item 6 teardown → alarm 90.
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
${guard(all.map(f => [f.sig, f.base, f.applied]), 'BASE_CHANGED')}
${upBodies}
${after(all.map(f => [f.sig, f.applied]), 'BODY_DRIFT')}
${OWNERS}
commit;
`;

const rollback = `-- Rollback of ${NAME}, the first step back after the next15 SQL line (this → fix rollback → item 6 teardown → alarm 90):
-- tu_apply_internal_v1, tu_anchor_series_op_v1 and tu_flow_publish_v1/v2 back to their next15 bodies. No row depends on
-- them: it can run at any time. After it, a repeat.delete goes to the trash whatever the repeat holds (as next15), an undo on
-- v1 may trash a repeat holding a record again, 휴지통 비우기 takes a trashed one holding a record, a Flow write may trash
-- one, or a task holding one as its step becomes a repeat again, and an 이정표 move may cut today's round; a delete may
-- take another device's records it never read, 휴지통 비우기 may take a live task under one it takes, and a task may be
-- put under one in the trash. Repeats this stopped or brought back, and tasks it kept or took off a parent, stay so (a stop
-- is an ordinary state). Same signatures, attributes, owners and ACLs.
-- md5 of prosrc (\\r removed): after → next15 state
${all.map(f => `--   ${f.sig.padEnd(52)} ${f.applied}  →  ${f.base}`).join('\n')}
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
${guard(all.map(f => [f.sig, f.applied, f.base]), 'BASE_CHANGED')}
${downBodies}
${after(all.map(f => [f.sig, f.base]), 'BODY_DRIFT')}
${OWNERS}
commit;
`;

// The final verify: the fix _verify (the line's final state) with the four bodies this step changes at their new
// fingerprints, plus the functions the conversion leans on, then this rule's own counts.
const fixVerify = LF(fs.readFileSync(path.join(root, 'supabase/operator', FIX1 + '_verify.sql'), 'utf8'));
const fixHead = fixVerify.slice(0, fixVerify.indexOf('begin read only;'));
const fixStats = fixVerify.slice(fixVerify.indexOf('-- Emptyings kept since'));
let verify = replaceOnce(fixVerify, fixHead, `-- Read-only post-apply verification of ${NAME}: the final state of the next15 SQL line and this step together (the
-- fix _verify, ${FIX1}_verify.sql, stops with NOT_APPLIED on tu_apply_internal_v1 once this is applied; this replaces it).
-- Changes nothing.
`, 'verify head');
verify = replaceOnce(verify, `      ('${SHARED_SIG}','${NEXT15[0][2]}'),\n`, `      ('${SHARED_SIG}','${fns[0].applied}'),\n`, 'verify shared');
// r2: the other three bodies this step changes, at their new fingerprints.
for (const f of fns.slice(1)) verify = replaceOnce(verify, `('${f.sig}','${f.base}')`, `('${f.sig}','${f.applied}')`, 'verify ' + f.sig);
verify = replaceOnce(verify, `      ('tu_apply_v2(text,text)','${NEXT15[2][2]}')\n    ) v(signature,want) loop`,
  `      ('tu_apply_v2(text,text)','${NEXT15[2][2]}'),
${pins.filter(p => !fixVerify.includes(`('${p.sig}',`)).map((p, i, list) => `      ('${p.sig}','${p.base}')${i < list.length - 1 ? ',' : ''}`).join('\n')}
    ) v(signature,want) loop`, 'verify pins');
verify = replaceOnce(verify, fixStats, `-- Deletes the server stopped instead (a repeat holding a record) and deletes that went to the trash, the last 7 days.
select count(*) filter (where kind='repeat.delete' and effect ? 'stopped') as stopped_deletes,
       count(*) filter (where kind='repeat.delete' and result='applied' and not (effect ? 'stopped')) as trashed_deletes,
       count(*) filter (where kind='stage3.undo' and result='kept-other') as undo_kept
  from flowme_private.tu_ops_v1 where server_at > now() - interval '7 days';
-- Repeats in the trash that hold a record (the same three records; from before this step): 휴지통 비우기 brings each back
-- stopped when it reaches it, 30 days after its delete.
select count(*) as trashed_with_records from flowme_private.tu_repeats_v1 r
  where r.deleted_at is not null and ${holds('r.id', '    ', 'r.owner_id')};
-- r3, r4: tasks a Flow plan sent to the trash (빼기, or a step made a repeat again) while their tree holds a record (from
-- before this step): 휴지통 비우기 brings each back, the same id, 30 days after its delete.
select count(*) as flow_trashed_with_records from flowme_private.tu_tasks_v1 t
  where t.deleted_at is not null and ${flowBatch('t.delete_batch')} and ${treeHolds('t.id', '    ', 't.owner_id')};
-- r5: live tasks under a task in the trash (a sub-task that came after its parent's delete, or one older rules left):
-- 휴지통 비우기 takes each off its parent, into its folder, when it reaches that parent.
select count(*) as live_under_trash from flowme_private.tu_tasks_v1 t
  join flowme_private.tu_tasks_v1 p on p.owner_id=t.owner_id and p.id=t.parent_id
  where t.deleted_at is null and p.deleted_at is not null;
rollback;
`, 'verify stats');

const write = (dir, name, text) => fs.writeFileSync(path.join(root, 'supabase', dir, name), text);
write('migrations', NAME + '.sql', migration);
write('rollback', NAME + '.sql', rollback);
write('operator', NAME + '_verify.sql', verify);
for (const f of all) console.log(f.sig, 'before', f.base, 'after', f.applied);
