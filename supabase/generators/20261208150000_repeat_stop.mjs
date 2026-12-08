// Generates supabase/{migrations,rollback,operator} files for 20261208150000_flowme_tu_repeat_stop_v1, the step after the
// next15 SQL line (alarm 00 → 01 → 02 → item 6 → fix 20261208120000 → this).
// Run from the repo root: node supabase/generators/20261208150000_repeat_stop.mjs
// It reads the latest definition of tu_apply_internal_v1 (the fix's shared apply body) from the migrations before it, checks
// that it and every function it leans on are at the next15 final state (fingerprints 'after'), and changes three places of
// that body. Nothing is applied.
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

// A repeat holds a record: a live round row, record note or time block on it (model/anchor-series-ops hasRepeatRecords;
// server/memory-backend repeatHasRecords; the fix's v2 undo rule reads the same three).
const holds = (id, pad) => `(exists(select 1 from flowme_private.tu_occurrences_v1 o where o.owner_id=actor and o.repeat_id=${id} and o.deleted_at is null)
${pad}or exists(select 1 from flowme_private.tu_record_notes_v1 n where n.owner_id=actor and n.target_type='repeat' and n.target_id=${id} and n.deleted_at is null)
${pad}or exists(select 1 from flowme_private.tu_time_blocks_v1 k where k.owner_id=actor and k.target_type='repeat' and k.target_id=${id} and k.deleted_at is null))`;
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
const OP_AFTER = `          -- 20261208150000 (반복 지울지 멈출지, 12/8): a repeat.delete is decided with what the repeat holds when it is applied,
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
          -- 20261208150000: an undo never takes a repeat to the trash while it holds a record: one its command made (Codex r1
          -- FIX 1, read by tu_operation_internal_v2 only until now, so v1 reads it here too) or brought back from the trash.
          -- Nothing changes (kept-other). Mirrors keptByRecords in lib/flow/task-unit/server/memory-backend.ts.
          if op->>'kind'='stage3.undo' and flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at','undoOf'])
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
`;
const DECLARE_BEFORE = '  phase3_compound boolean;\n  series_unknown boolean;\n';
const DECLARE_AFTER = DECLARE_BEFORE + '  run_op jsonb;\n  stop_day date;\n';
const body = replaceOnce(replaceOnce(replaceOnce(shared.body, DECLARE_BEFORE, DECLARE_AFTER, 'declare'),
  OP_BEFORE, OP_AFTER, 'operation'), EFFECT_BEFORE, EFFECT_AFTER, 'effect');
const sharedSql = head(shared) + shared.tag + body + shared.tag + ';';

// signature, md5 before (next15 state), md5 after. Only the shared body changes; the rest is pinned unchanged.
const fns = [{ sig: SHARED_SIG, from: shared.file, base: NEXT15[0][2], applied: md5(body) }];
const pins = NEXT15.slice(1).map(([, sig, h]) => ({ sig, base: h, applied: h }));
const all = [...fns, ...pins];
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
-- Order: after the fix (the guard expects the next15 final state below) and before the app that sends 반복 지우기 for 묶음
-- 빼기 / 폴더 지우기 (an app from before this sends repeat.stop there itself; that still works). An app with this rule that
-- meets a server without it trashes a repeat holding another device's record (as before item 6).
-- Changes no other function: tu_dispatch_stage3 (alarm 02, in place), tu_operation_internal_v1/v2, tu_purge_stage3 and the
-- triggers stay as they are (pinned below unchanged).
-- md5 of prosrc (\\r removed): next15 state → after
${all.map(f => `--   ${f.sig.padEnd(52)} ${f.base}  →  ${f.applied}${f.from ? `  (${f.from})` : ''}`).join('\n')}
-- Rollback: supabase/rollback/${NAME}.sql (no row depends on it; repeats stopped by it stay stopped). Reverse order: this →
-- the fix rollback (it stops with BASE_CHANGED while this is applied) → item 6 teardown → alarm 90.
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
${guard(all.map(f => [f.sig, f.base, f.applied]), 'BASE_CHANGED')}
${sharedSql}
revoke all on function flowme_private.${SHARED_SIG} from public,anon,authenticated,service_role;

${after(all.map(f => [f.sig, f.applied]), 'BODY_DRIFT')}
${OWNERS}
commit;
`;

const rollback = `-- Rollback of ${NAME}, the first step back after the next15 SQL line (this → fix rollback → item 6 teardown → alarm 90):
-- tu_apply_internal_v1 back to the fix's body. No row depends on it: it can run at any time. After it, a repeat.delete goes
-- to the trash whatever the repeat holds (as next15), and an undo on v1 may trash a repeat holding a record again. Repeats
-- this stopped stay stopped (a stop is an ordinary state). Same signature, attributes, owner and ACL.
-- md5 of prosrc (\\r removed): after → next15 state
${all.map(f => `--   ${f.sig.padEnd(52)} ${f.applied}  →  ${f.base}`).join('\n')}
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
${guard(all.map(f => [f.sig, f.applied, f.base]), 'BASE_CHANGED')}
${shared.full}
revoke all on function flowme_private.${SHARED_SIG} from public,anon,authenticated,service_role;

${after(all.map(f => [f.sig, f.base]), 'BODY_DRIFT')}
${OWNERS}
commit;
`;

// The final verify: the fix _verify (the line's final state) with tu_apply_internal_v1 at this body, plus the two functions
// the conversion leans on, then this rule's own counts.
const fixVerify = LF(fs.readFileSync(path.join(root, 'supabase/operator', FIX1 + '_verify.sql'), 'utf8'));
const fixHead = fixVerify.slice(0, fixVerify.indexOf('begin read only;'));
const fixStats = fixVerify.slice(fixVerify.indexOf('-- Emptyings kept since'));
let verify = replaceOnce(fixVerify, fixHead, `-- Read-only post-apply verification of ${NAME}: the final state of the next15 SQL line and this step together (the
-- fix _verify, ${FIX1}_verify.sql, stops with NOT_APPLIED on tu_apply_internal_v1 once this is applied; this replaces it).
-- Changes nothing.
`, 'verify head');
verify = replaceOnce(verify, `      ('${SHARED_SIG}','${NEXT15[0][2]}'),\n`, `      ('${SHARED_SIG}','${fns[0].applied}'),\n`, 'verify shared');
verify = replaceOnce(verify, `      ('tu_apply_v2(text,text)','${NEXT15[2][2]}')\n    ) v(signature,want) loop`,
  `      ('tu_apply_v2(text,text)','${NEXT15[2][2]}'),
${pins.filter(p => !fixVerify.includes(`('${p.sig}',`)).map((p, i, list) => `      ('${p.sig}','${p.base}')${i < list.length - 1 ? ',' : ''}`).join('\n')}
    ) v(signature,want) loop`, 'verify pins');
verify = replaceOnce(verify, fixStats, `-- Deletes the server stopped instead (a repeat holding a record) and deletes that went to the trash, the last 7 days.
select count(*) filter (where kind='repeat.delete' and effect ? 'stopped') as stopped_deletes,
       count(*) filter (where kind='repeat.delete' and result='applied' and not (effect ? 'stopped')) as trashed_deletes,
       count(*) filter (where kind='stage3.undo' and result='kept-other') as undo_kept
  from flowme_private.tu_ops_v1 where server_at > now() - interval '7 days';
-- Repeats in the trash that hold a record (from before this step): 휴지통 비우기 still takes them 30 days after their delete.
select count(*) as trashed_with_records from flowme_private.tu_repeats_v1 r
  where r.deleted_at is not null and (exists(select 1 from flowme_private.tu_occurrences_v1 o where o.owner_id=r.owner_id and o.repeat_id=r.id and o.deleted_at is null)
    or exists(select 1 from flowme_private.tu_record_notes_v1 n where n.owner_id=r.owner_id and n.target_type='repeat' and n.target_id=r.id and n.deleted_at is null));
rollback;
`, 'verify stats');

const write = (dir, name, text) => fs.writeFileSync(path.join(root, 'supabase', dir, name), text);
write('migrations', NAME + '.sql', migration);
write('rollback', NAME + '.sql', rollback);
write('operator', NAME + '_verify.sql', verify);
for (const f of all) console.log(f.sig, 'before', f.base, 'after', f.applied);
