// Generates supabase/{migrations,rollback,operator} files for 20261208120000_flowme_tu_fix1_v1 from the repository's latest
// definition of the two replaced functions. Run from the repo root: node supabase/generators/20261208120000_fix1.mjs
// Rebase: when a newer migration replaces tu_apply_v1 or tu_time_block_op_v1, add it to the repo and run this again; the two
// edits below go into that newer body and every md5 in the three files follows. Nothing is applied.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const NAME = '20261208120000_flowme_tu_fix1_v1';
const root = process.cwd();
const migDir = path.join(root, 'supabase/migrations');
const md5 = s => crypto.createHash('md5').update(s.replace(/\r/g, ''), 'utf8').digest('hex');
const LF = s => s.replace(/\r\n/g, '\n');
const re = /create\s+(?:or\s+replace\s+)?function\s+flowme_private\.([a-z0-9_]+)\s*\(([^)]*)\)\s*returns[\s\S]*?\bas\s+(\$[a-z_]*\$)([\s\S]*?)\3\s*;/gi;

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

// fix1 P0-2: block.delete may carry base, the slot the device saw; a block moved or resized since stays (kept-other).
// fix1 P1-1: a command of two or more ops holding an undo (undoOf) is all or nothing, like a phase-3 command. A 날짜
// 되돌리기 (task.move with undoOf) keeps its own rule: one that lost becomes a 'when' conflict card beside the rest
// (Codex int-i r2 P1-2, actions/organize.test.ts).
// fix3: block.put may carry base too, which makes it a restore (the undo of a delete): it brings back only a block that is
// deleted and still in that slot; otherwise kept-other. Mirrors model/time-blocks.ts timeBlockDecision.
const SEEN = `(op ? 'base' and (not flowme_private.tu_keys_internal_v1(op->'base',array['day','start','minutes'])
         or not flowme_private.tu_date_internal_v1(op->'base'->'day')
         or not flowme_private.tu_uint_internal_v1(op->'base'->'start') or not flowme_private.tu_uint_internal_v1(op->'base'->'minutes')
         or (op->'base'->>'start')::numeric>1439 or (op->'base'->>'minutes')::numeric<5 or (op->'base'->>'minutes')::numeric>1440
         or (op->'base'->>'start')::numeric+(op->'base'->>'minutes')::numeric>1440))`;
const restore = body => replaceOnce(replaceOnce(body,
  `    if not flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at','target','targetId','day','start','minutes'])
       or op->>'target' is distinct from 'task'
`, `    -- 20261208120000 (fix3): an optional base makes the put a restore (the undo of a delete): the slot this device emptied.
    if not flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at','target','targetId','day','start','minutes'],array['base'])
       or ${SEEN}
       or op->>'target' is distinct from 'task'
`, 'put shape'),
  `  if had_prior and (prior.target_type<>'task' or prior.target_id<>target) then
    raise exception using errcode='TU001',message='shape';
  end if;
`, `  if had_prior and (prior.target_type<>'task' or prior.target_id<>target) then
    raise exception using errcode='TU001',message='shape';
  end if;
  -- 20261208120000 (fix3): a restore brings back only the block this device emptied (deleted, still in the slot it saw);
  -- moved, or never emptied (the server kept it for another device), it stays: kept-other, no reason, the app says nothing.
  if op ? 'base' and not (had_prior and prior.deleted_at is not null and prior.day=(op->'base'->>'day')::date
      and prior.start_min=(op->'base'->>'start')::integer and prior.minutes=(op->'base'->>'minutes')::integer) then
    return '{"result":"kept-other"}'::jsonb;
  end if;
`, 'put restore');
const edits = {
  tu_time_block_op_v1: body => restore(replaceOnce(replaceOnce(body,
    `  elsif kind='block.delete' then
    if not flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at']) or not flowme_private.tu_text_internal_v1(op->'id',1,160) then
      raise exception using errcode='TU001',message='shape';
    end if;
`, `  elsif kind='block.delete' then
    -- 20261208120000 (fix1 P0-2): an optional base, the slot the device saw (day, start, minutes; the checks of block.put).
    if not flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at'],array['base']) or not flowme_private.tu_text_internal_v1(op->'id',1,160)
       or (op ? 'base' and (not flowme_private.tu_keys_internal_v1(op->'base',array['day','start','minutes'])
         or not flowme_private.tu_date_internal_v1(op->'base'->'day')
         or not flowme_private.tu_uint_internal_v1(op->'base'->'start') or not flowme_private.tu_uint_internal_v1(op->'base'->'minutes')
         or (op->'base'->>'start')::numeric>1439 or (op->'base'->>'minutes')::numeric<5 or (op->'base'->>'minutes')::numeric>1440
         or (op->'base'->>'start')::numeric+(op->'base'->>'minutes')::numeric>1440)) then
      raise exception using errcode='TU001',message='shape';
    end if;
`, 'delete shape'),
    `    if prior.deleted_at is not null then return '{"result":"noop"}'::jsonb; end if;
`, `    if prior.deleted_at is not null then return '{"result":"noop"}'::jsonb; end if;
    -- A block another device moved, resized or put on another day since this device saw it stays; the app says nothing.
    if op ? 'base' and (prior.day<>(op->'base'->>'day')::date or prior.start_min<>(op->'base'->>'start')::integer
        or prior.minutes<>(op->'base'->>'minutes')::integer) then
      return '{"result":"kept-other"}'::jsonb;
    end if;
`, 'delete base')),
  tu_apply_v1: body => replaceOnce(replaceOnce(body,
    `        where q->>'kind' like 'task.%' and t.own_values ?| array['base','due_base','milestone']));
`, `        where q->>'kind' like 'task.%' and t.own_values ?| array['base','due_base','milestone'])
      -- 20261208120000 (fix1 P1-1): one 되돌리기 of several changes (store undoGroup) lands whole or not at all.
      or exists(select 1 from jsonb_array_elements(command->'ops') q where q ? 'undoOf' and q->>'kind'<>'task.move'));
`, 'apply compound'),
    `        if phase3_compound and result_name in ('kept-other','conflict') then raise exception using errcode='TU001',message='exists'; end if;
`, `        -- 20261208120000 (fix4): a block op's kept-other is no failure (the block stays, quietly), so it never refuses the rest.
        if phase3_compound and (result_name='conflict' or result_name='kept-other' and op->>'kind' not like 'block.%') then
          raise exception using errcode='TU001',message='exists';
        end if;
`, 'apply block kept'),
};

const out = {};
for (const [fn, edit] of Object.entries(edits)) {
  const def = latest.get(fn);
  if (!def) throw Error('missing ' + fn);
  const body = edit(def.body);
  out[fn] = { ...def, newBody: body, newFull: def.full.replace(def.body, () => body), base: md5(def.body), applied: md5(body) };
}
const SIG = { tu_time_block_op_v1: 'tu_time_block_op_v1(jsonb,jsonb)', tu_apply_v1: 'tu_apply_v1(text,text)' };
const guard = (pairs, verify = false) => `do $guard$
declare r record; got text;
begin
  for r in select * from (values
${pairs.map(([s, a, b], i) => `      ('${s}',${a === null ? 'null::text' : `'${a}'`},'${b}')${i < pairs.length - 1 ? ',' : ''}`).join('\n')}
    ) v(signature,base_md5,applied_md5) loop
    select md5(replace(p.prosrc,E'\\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if got is distinct from r.base_md5 and got is distinct from r.applied_md5 then
      raise exception '${verify ? 'NOT_APPLIED' : 'BASE_CHANGED'} % expected % or % got %',r.signature,r.base_md5,r.applied_md5,got;
    end if;
  end loop;
end;
$guard$;
`;
const fns = ['tu_time_block_op_v1', 'tu_apply_v1'];
const lines = fns.map(f => `--   ${SIG[f].padEnd(34)} base ${out[f].base} (${out[f].file})  →  ${out[f].applied}`).join('\n');

const migration = `-- fix1 (12/8 Codex QA of next-batch int): two server rules. Not applied by this change: the operator backs up, applies,
-- then runs supabase/operator/${NAME}_verify.sql. Generated by supabase/generators/20261208120000_fix1.mjs.
--   tu_time_block_op_v1  P0-2: block.delete may carry base {day,start,minutes}, the slot the device saw when 끝내기 emptied
--       the time ahead. A block moved, resized or put on another day since stays: kept-other (no reason, no held notice; the
--       app keeps it quietly). Without base, as before. Mirrors model/time-blocks.ts timeBlockDecision and wire.ts.
--       fix3: block.put may carry the same base, which makes it a restore (the undo of a delete, '내가 지운 칸 되살리기'):
--       it brings the block back only while it is deleted and still in that slot; moved, or never emptied (a delete the
--       server kept), it stays: kept-other. Same answer whether the delete went in the same batch or an earlier one.
--   tu_apply_v1         P1-1: a command of two or more ops where one holds undoOf (one 되돌리기 of several changes, store
--       undoGroup) is all or nothing, like a phase-3 command: one kept-other or conflict rejects the whole command ('exists').
--       A 날짜 되돌리기 (task.move with undoOf) keeps its rule: a lost one is a 'when' conflict card beside the rest.
--       fix4: a block op's kept-other is no failure in such a command (the block stays, quietly); the rest applies. So a
--       goal's 끝냄 취소 lands beside a restore that was not this device's to make. Every other kept-other or conflict
--       still refuses the whole command. Changed: the phase3_compound expression and that check. Mirrors
--       server/memory-backend.ts.
-- Order: this goes out before the app that sends base (an app from before this sends none). An app with base that still
-- meets a server without this gets 'shape' for the whole command (nothing changes) and sends no block op again: the block
-- stays (fix2/fix3, store/outbox.ts settleBlockAnswer; no emptying or restore is ever sent without base).
-- item 6 (20261207130000, tu_apply_v2) pins tu_apply_v1's base md5 and copies its old body: item 6과 같이 갈 때는 합칠 때
-- 다시 생성 (run this generator again on the combined migrations; the md5s below then change).
-- md5 of prosrc (\\r removed): base → after
${lines}
-- Rollback: supabase/rollback/${NAME}.sql (both base bodies; no row depends on either).
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
${guard(fns.map(f => [SIG[f], out[f].base, out[f].applied]))}
${out.tu_time_block_op_v1.newFull}
revoke all on function flowme_private.tu_time_block_op_v1(jsonb,jsonb) from public,anon,authenticated,service_role;

${out.tu_apply_v1.newFull}

do $after$
declare got text;
begin
  select md5(replace(p.prosrc,E'\\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_time_block_op_v1(jsonb,jsonb)');
  if got is distinct from '${out.tu_time_block_op_v1.applied}' then raise exception 'BODY_DRIFT tu_time_block_op_v1 got %',got; end if;
  select md5(replace(p.prosrc,E'\\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_apply_v1(text,text)');
  if got is distinct from '${out.tu_apply_v1.applied}' then raise exception 'BODY_DRIFT tu_apply_v1 got %',got; end if;
end;
$after$;
commit;
`;

const rollback = `-- Rollback of ${NAME}: tu_time_block_op_v1 and tu_apply_v1 back to their base bodies. No row depends on either: it can
-- run at any time. After it, a block.delete with base is refused as 'shape' (the app then sends nothing again: the block
-- stays), and an undo of several changes may land in part again. Same signatures, attributes and ACL.
-- md5 of prosrc (\\r removed): after → base
${fns.map(f => `--   ${SIG[f].padEnd(34)} ${out[f].applied} → ${out[f].base}`).join('\n')}
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
${guard(fns.map(f => [SIG[f], out[f].applied, out[f].base]))}
${out.tu_time_block_op_v1.full}
revoke all on function flowme_private.tu_time_block_op_v1(jsonb,jsonb) from public,anon,authenticated,service_role;

${out.tu_apply_v1.full}

do $after$
declare got text;
begin
  select md5(replace(p.prosrc,E'\\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_time_block_op_v1(jsonb,jsonb)');
  if got is distinct from '${out.tu_time_block_op_v1.base}' then raise exception 'BODY_DRIFT tu_time_block_op_v1 got %',got; end if;
  select md5(replace(p.prosrc,E'\\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_apply_v1(text,text)');
  if got is distinct from '${out.tu_apply_v1.base}' then raise exception 'BODY_DRIFT tu_apply_v1 got %',got; end if;
end;
$after$;
commit;
`;

const verify = `-- Read-only post-apply verification of ${NAME}. Changes nothing.
begin read only;
set local search_path=pg_catalog;
do $guard$
declare r record; got text;
begin
  for r in select * from (values
${fns.map((f, i) => `      ('${SIG[f]}','${out[f].applied}')${i < fns.length - 1 ? ',' : ''}`).join('\n')}
    ) v(signature,applied_md5) loop
    select md5(replace(p.prosrc,E'\\r','')) into got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if got is distinct from r.applied_md5 then
      raise exception 'NOT_APPLIED % expected % got %',r.signature,r.applied_md5,got;
    end if;
  end loop;
end;
$guard$;
do $acl$
begin
  if exists(select from (values ('anon'),('authenticated'),('service_role')) actor(role_name)
       where has_function_privilege(actor.role_name,'flowme_private.tu_time_block_op_v1(jsonb,jsonb)','execute')) then
    raise exception 'TIME_BLOCKS_ACL_CHANGED';
  end if;
  if has_function_privilege('anon','flowme_private.tu_apply_v1(text,text)','execute') then
    raise exception 'APPLY_ACL_CHANGED';
  end if;
end;
$acl$;
-- Emptyings kept since (the answer to a block.delete whose block had moved), and undo commands refused whole.
select count(*) filter (where kind='block.delete' and result='kept-other') as kept_blocks,
       count(*) filter (where kind='block.put' and payload ? 'base' and result='kept-other') as kept_restores,
       count(*) filter (where payload ? 'undoOf' and result='rejected' and effect->>'reason'='exists') as undo_refused
  from flowme_private.tu_ops_v1 where server_at > now() - interval '7 days';
rollback;
`;

const write = (dir, name, text) => fs.writeFileSync(path.join(root, 'supabase', dir, name), text);
write('migrations', NAME + '.sql', migration);
write('rollback', NAME + '.sql', rollback);
write('operator', NAME + '_verify.sql', verify);
for (const f of fns) console.log(f, out[f].file, 'base', out[f].base, 'after', out[f].applied);
