// Generates supabase/{migrations,rollback,operator} files for 20261208120000_flowme_tu_fix1_v1, the last step of one SQL line:
//   alarm 00 → 01 → 02 → item 6 (20261207130000_flowme_tu_anchor_series_v1) → this.
// Run from the repo root: node supabase/generators/20261208120000_fix1.mjs
// It reads the latest definition of every function it replaces from the migrations before it (item 6 included) and imports
// the item 6 generator for that migration's lists and md5s (the item 6 state this guard expects, and the final state this
// _verify checks). Rebase: when a newer migration replaces one of these functions, add it and run this again. Nothing is applied.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { anchorSeries as item6 } from './20261207130000_anchor_series.mjs';

const NAME = '20261208120000_flowme_tu_fix1_v1';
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

// ---- tu_time_block_op_v1 (unchanged by item 6; v1 and v2 both reach it through tu_operation_internal_v1).
// fix1 P0-2: block.delete may carry base, the slot the device saw; a block moved or resized since stays (kept-other).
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
const blockEdit = body => restore(replaceOnce(replaceOnce(body,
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
`, 'delete base'));

// ---- The two apply rules, the same text in v1 and v2 (item 6 copied v1 into v2 and left these lines as they were).
// fix1 P1-1: a command of two or more ops holding an undo (undoOf) is all or nothing, like a phase-3 command. A 날짜 되돌리기
// (task.move with undoOf) keeps its own rule: one that lost becomes a 'when' conflict card beside the rest.
// fix4: a block op's kept-other is no failure in such a command (the block stays, quietly); the rest applies.
const applyFix = body => replaceOnce(replaceOnce(body,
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
`, 'apply block kept');

// ---- One body for v1 and v2 (brief 12/8: fix once). Item 6 made tu_apply_v2 from tu_apply_v1 by six edits; here each is a
// piece with its v1 text, its v2 text and the shared text, which reads `with_series` (false: v1, true: v2). The shared body is
// v1 (with the fix) with every piece swapped to its shared text; the generator checks that the same pieces swapped to their
// v2 text give item 6's tu_apply_v2 (with the fix) exactly, so with_series true is v2 and false is v1, piece by piece.
const indent = s => s.split('\n').map(l => (l ? '  ' + l : l)).join('\n');
const ruleLines = item6.RULE10_BEFORE.split('\n');
const ruleComment = ruleLines.filter(l => l.startsWith('      --')).join('\n') + '\n';
const ruleStatement = ruleLines.filter(l => l && !l.startsWith('      --')).join('\n') + '\n';
if (ruleComment + ruleStatement !== item6.RULE10_BEFORE) throw Error('rule 10: comment lines, then the statement');
const opCall = (v, pad) => `${pad}outcome := flowme_private.tu_operation_internal_${v}(op, pg_catalog.jsonb_build_object(
${pad}  's', current_seq, 't', least((op->'at')::bigint, now_ms), 'd', batch->>'deviceId'));
`;
const pageCall = (v, pad) => `${pad}page := flowme_private.tu_page_internal_${v}((batch->'cursor')::bigint, current_seq, 500, true);
`;
const LOOP = `      for op in select item from pg_catalog.jsonb_array_elements(command->'ops') as entries(item) loop
        select o.* into stored`;
const pieces = [
  { label: 'declare', v1: '  phase3_compound boolean;\n', v2: '  phase3_compound boolean;\n  series_unknown boolean;\n',
    shared: '  phase3_compound boolean;\n  series_unknown boolean;\n' },
  { label: 'compound', v1: `q->>'kind' ~ '^(repeat|occ|memo|settings|stage3|trash)${B}.'`,
    v2: `q->>'kind' ~ '^(repeat|occ|memo|settings|stage3|trash|series)${B}.'`,
    shared: `(q->>'kind' ~ '^(repeat|occ|memo|settings|stage3|trash)${B}.' or with_series and q->>'kind' like 'series.%')` },
  { label: 'rule 10 read', v1: `    begin\n${LOOP}`, v2: `    begin\n${item6.RULE10_BEFORE}${LOOP}`,
    shared: `    begin\n${ruleComment}      -- 20261208120000: v1 (with_series false) reads no series row; the statement is planned only for v2.
      series_unknown:=false;
      if with_series then
${indent(ruleStatement.slice(0, -1))}
      end if;
${LOOP}` },
  { label: 'rule 10 refuse', v1: `      end loop;\n    exception when others then`,
    v2: `      end loop;\n      if series_unknown then raise exception using errcode='TU001',message='exists'; end if;\n    exception when others then`,
    shared: `      end loop;\n      if series_unknown then raise exception using errcode='TU001',message='exists'; end if;\n    exception when others then` },
  { label: 'operation', v1: opCall('v1', '          '), v2: opCall('v2', '          '),
    shared: `          if with_series then
${opCall('v2', '            ')}          else
${opCall('v1', '            ')}          end if;
` },
  { label: 'page', v1: pageCall('v1', '  '), v2: pageCall('v2', '  '),
    shared: `  if with_series then
${pageCall('v2', '    ')}  else
${pageCall('v1', '    ')}  end if;
` },
];
const swap = (body, to) => pieces.reduce((b, p) => replaceOnce(b, p.v1, p[to], p.label + ' ' + to), body);

const v1 = def('tu_apply_v1'), v2 = def('tu_apply_v2'), block = def('tu_time_block_op_v1');
const v2Item6 = item6.created.find(c => c.signature === 'tu_apply_v2(text,text)');
if (md5(v2.body) !== v2Item6.md5) throw Error('tu_apply_v2 differs from the item 6 generator: run that first');
if (v1.file >= item6.NAME || md5(v1.body) !== item6.bases.find(b => b.name === 'tu_apply_v1').md5) throw Error('tu_apply_v1 is not item 6\'s base');
const v1Fixed = applyFix(v1.body), v2Fixed = applyFix(v2.body);
if (swap(v1Fixed, 'v2') !== v2Fixed) throw Error('the six pieces do not make item 6\'s tu_apply_v2 from tu_apply_v1');
const SHARED_SIG = 'tu_apply_internal_v1(text,text,boolean)';
const sharedBody = swap(v1Fixed, 'shared');
const sharedHead = replaceOnce(replaceOnce(head(v1).replace(/^create\s+(?:or\s+replace\s+)?function/i, 'create or replace function'),
  'flowme_private.tu_apply_v1(batch_text text, proof text)', 'flowme_private.tu_apply_internal_v1(batch_text text, proof text, with_series boolean)', 'shared name'),
  'security definer', 'security invoker', 'shared invoker');
const sharedSql = sharedHead + v1.tag + sharedBody + v1.tag + ';';
const wrapperBody = series => `
begin
  -- 20261208120000: tu_apply_v1 and tu_apply_v2 run one body, tu_apply_internal_v1 (fix1/fix4 in one place). with_series ${series}:
  -- ${series ? 'item 6 (series ops, the series rule 10, tu_operation_internal_v2, tu_page_internal_v2).' : 'as before item 6 (tu_operation_internal_v1, tu_page_internal_v1; no series row is read).'}
  return flowme_private.tu_apply_internal_v1(batch_text, proof, ${series});
end;
`;
const wrapper = (d, series) => ({ body: wrapperBody(series), sql: head(d) + d.tag + wrapperBody(series) + d.tag + ';' });
const w1 = wrapper(v1, false), w2 = wrapper(v2, true);
const blockBody = blockEdit(block.body);

// signature, md5 before (item 6 state), md5 after; null = absent.
const fns = [
  { sig: 'tu_time_block_op_v1(jsonb,jsonb)', from: block.file, base: md5(block.body), applied: md5(blockBody) },
  { sig: SHARED_SIG, from: null, base: null, applied: md5(sharedBody) },
  { sig: 'tu_apply_v1(text,text)', from: v1.file, base: md5(v1.body), applied: md5(w1.body) },
  { sig: 'tu_apply_v2(text,text)', from: v2.file, base: md5(v2.body), applied: md5(w2.body) },
];
// Item 6 functions the shared body calls: there and exactly item 6's, before and after (this migration does not change them).
const calls = ['tu_operation_internal_v2(jsonb,jsonb)', 'tu_page_internal_v2(bigint,bigint,integer,boolean)']
  .map(sig => { const c = item6.created.find(x => x.signature === sig); if (!c) throw Error('item 6 has no ' + sig); return { sig, base: c.md5, applied: c.md5 }; });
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
  if to_regprocedure('flowme_private.tu_operation_internal_v1(jsonb,jsonb)') is null or to_regprocedure('flowme_private.tu_page_internal_v1(bigint,bigint,integer,boolean)') is null
     or to_regclass('flowme_private.tu_anchor_series_v1') is null then
    raise exception '${label} item 6 (${item6.NAME}) or a v1 helper is missing';
  end if;
end;
$guard$;`;
// The wrappers are security definer and call the shared body as their owner: one owner for the three.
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
const line = f => `--   ${f.sig.padEnd(42)} ${f.base ?? '(absent)'}  →  ${f.applied}${f.from ? `  (${f.from})` : ''}`;

const migration = `-- fix1~fix4 (12/8 Codex QA of next-batch int), rebased on item 6: the last step of one SQL line,
--   alarm 00 → 01 → 02 → item 6 (_precheck → migration → _verify, its 고침 전 단계 검사) → this → this _verify,
--   item 6 = ${item6.NAME}.
-- Not applied by this change: the operator backs up, applies, then runs supabase/operator/${NAME}_verify.sql
-- (the final state of item 6 and this together). Generated by supabase/generators/20261208120000_fix1.mjs.
--   tu_time_block_op_v1  P0-2: block.delete may carry base {day,start,minutes}, the slot the device saw when 끝내기 emptied
--       the time ahead. A block moved, resized or put on another day since stays: kept-other (no reason, no held notice; the
--       app keeps it quietly). Without base, as before. Mirrors model/time-blocks.ts timeBlockDecision and wire.ts.
--       fix3: block.put may carry the same base, which makes it a restore (the undo of a delete, '내가 지운 칸 되살리기'):
--       it brings the block back only while it is deleted and still in that slot; moved, or never emptied (a delete the
--       server kept), it stays: kept-other. v1 and v2 both reach it (tu_operation_internal_v2 hands block ops to v1).
--   tu_apply_internal_v1(batch_text, proof, with_series)  new: the one body of tu_apply_v1 (with_series false) and
--       tu_apply_v2 (true), so the two rules below are written once. It is tu_apply_v1 with the rules and item 6's six edits,
--       each guarded by with_series: a series row is read, a series op counted and the v2 dispatcher and page called only
--       when it is true. Security invoker, no grant: it runs as the owner of the two wrappers (one owner, checked).
--     P1-1: a command of two or more ops where one holds undoOf (one 되돌리기 of several changes, store undoGroup) is all
--       or nothing, like a phase-3 command: one kept-other or conflict rejects the whole command ('exists'). A 날짜
--       되돌리기 (task.move with undoOf) keeps its rule: a lost one is a 'when' conflict card beside the rest.
--     fix4: a block op's kept-other is no failure in such a command (the block stays, quietly); the rest applies. So a
--       goal's 끝냄 취소 lands beside a restore that was not this device's to make. Every other kept-other or conflict
--       still refuses the whole command. Mirrors server/memory-backend.ts.
--   tu_apply_v1, tu_apply_v2  replaced in place by a call of the shared body (same signature, attributes, owner and grants).
-- Order: after item 6 (the guard below expects its state: tu_apply_v1 at its base, tu_apply_v2, tu_operation_internal_v2 and
-- tu_page_internal_v2 at item 6's md5) and before the app that sends base (an app from before this sends none). An app with
-- base that still meets a server without this gets 'shape' for the whole command (nothing changes) and sends no block op
-- again: the block stays (fix2/fix3, store/outbox.ts settleBlockAnswer; no emptying or restore is ever sent without base).
-- Alarm 02 replaced tu_dispatch_stage3 in place; this changes neither it nor tu_operation_internal_v1, which call no
-- function changed here (block ops go tu_operation_internal_v1 → tu_time_block_op_v1). Alarm 03 (its KST 00:00~05:50
-- window after the app) changes tu_account_clear_v1 only; the _verify accepts that body with or without it.
-- md5 of prosrc (\\r removed): item 6 state → after
${fns.map(line).join('\n')}
-- Rollback: supabase/rollback/${NAME}.sql (no row depends on any of these). Reverse order: this →
-- item 6 teardown (only an install whose series write never opened; it stops while this is applied) → alarm 90 (it stops
-- while item 6 is applied).
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
${guard([...fns.map(f => [f.sig, f.base, f.applied]), ...calls.map(c => [c.sig, c.base, c.applied])], 'BASE_CHANGED')}
${head(block)}${block.tag}${blockBody}${block.tag};
revoke all on function flowme_private.tu_time_block_op_v1(jsonb,jsonb) from public,anon,authenticated,service_role;

${sharedSql}
revoke all on function flowme_private.${SHARED_SIG} from public,anon,authenticated,service_role;

${w1.sql}

${w2.sql}

${after(fns.map(f => [f.sig, f.applied]), 'BODY_DRIFT')}
${OWNERS}
commit;
`;

const rollback = `-- Rollback of ${NAME}, the first step back on the one SQL line (this → item 6 teardown → alarm 90):
-- tu_time_block_op_v1, tu_apply_v1 and tu_apply_v2 back to their item 6 bodies, then the shared body goes. No row depends on
-- any of them: it can run at any time. After it, a block.delete with base is refused as 'shape' (the app then sends nothing again: the block
-- stays), and an undo of several changes may land in part again. Same signatures, attributes and ACL.
-- md5 of prosrc (\\r removed): after → item 6 state
${fns.map(f => `--   ${f.sig.padEnd(42)} ${f.applied}  →  ${f.base ?? '(absent)'}`).join('\n')}
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
${guard([...fns.map(f => [f.sig, f.applied, f.base]), ...calls.map(c => [c.sig, c.applied, c.base])], 'BASE_CHANGED')}
${block.full}
revoke all on function flowme_private.tu_time_block_op_v1(jsonb,jsonb) from public,anon,authenticated,service_role;

${v1.full}

${v2.full}

drop function if exists flowme_private.${SHARED_SIG};
${after(fns.map(f => [f.sig, f.base]), 'BODY_DRIFT')}
commit;
`;

// The final state of item 6 and this together: every md5 item 6's own _verify pins (but tu_apply_v1 / tu_apply_v2, now the
// wrappers), this migration's four, item 6's public RPCs, tu_account_clear_v1 (with or without alarm 03), and item 6's ACL,
// RLS and guard-trigger check, the same text.
const finalRows = [
  ...item6.bases.filter(b => b.name !== 'tu_apply_v1').map(b => [b.signature, b.md5]),
  ...item6.created.filter(c => c.signature !== 'tu_apply_v2(text,text)').map(c => [c.signature, c.md5]),
  ...fns.map(f => [f.sig, f.applied]),
];
const verify = `-- Read-only post-apply verification of ${NAME}: the final state of the one SQL line's item 6 + fix part (item 6's own
-- _verify is the 고침 전 단계 검사 and stops with STAGE_PASSED once this is applied). Changes nothing.
begin read only;
set local search_path=pg_catalog;
do $guard$
declare r record; got text;
begin
  for r in select * from (values
${finalRows.map(([sig, h], i) => `      ('${sig}','${h}')${i < finalRows.length - 1 ? ',' : ''}`).join('\n')}
    ) v(signature,want) loop
    select ${md5q} into got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if got is distinct from r.want then
      raise exception 'NOT_APPLIED % expected % got %',r.signature,r.want,got;
    end if;
  end loop;
  for r in select * from (values
${Object.entries(item6.publicMd5).map(([sig, h], i, all) => `      ('${sig}','${h}')${i < all.length - 1 ? ',' : ''}`).join('\n')}
    ) v(signature,want) loop
    select ${md5q} into got from pg_proc p where p.oid=to_regprocedure('public.'||r.signature);
    if got is distinct from r.want then
      raise exception 'NOT_APPLIED public.% expected % got %',r.signature,r.want,got;
    end if;
  end loop;
  select ${md5q} into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_account_clear_v1()');
  if got is null or got not in ('${item6.clear.mine}','${item6.clear.both}') then
    raise exception 'NOT_APPLIED tu_account_clear_v1() expected ${item6.clear.mine} or ${item6.clear.both} (alarm 03 applied) got %',got;
  end if;
end;
$guard$;
${OWNERS}
do $apply_acl$
begin
  if exists(select from (values ('anon'),('authenticated'),('service_role')) actor(role_name)
       where has_function_privilege(actor.role_name,'flowme_private.tu_time_block_op_v1(jsonb,jsonb)','execute')
          or has_function_privilege(actor.role_name,'flowme_private.${SHARED_SIG}','execute')) then
    raise exception 'APPLY_ACL_CHANGED internal';
  end if;
  if has_function_privilege('anon','flowme_private.tu_apply_v1(text,text)','execute')
     or not has_function_privilege('authenticated','flowme_private.tu_apply_v1(text,text)','execute') then
    raise exception 'APPLY_ACL_CHANGED tu_apply_v1';
  end if;
end;
$apply_acl$;
${item6.SERIES_ACL_SQL}
-- Emptyings kept since (the answer to a block.delete whose block had moved), and undo commands refused whole.
select count(*) filter (where kind='block.delete' and result='kept-other') as kept_blocks,
       count(*) filter (where kind='block.put' and payload ? 'base' and result='kept-other') as kept_restores,
       count(*) filter (where payload ? 'undoOf' and result='rejected' and effect->>'reason'='exists') as undo_refused
  from flowme_private.tu_ops_v1 where server_at > now() - interval '7 days';
-- How many series exist (0 until FLOWME_TU_SERIES_WRITE is turned on).
select count(*) as series, count(*) filter (where deleted_at is null) as live_series,
  count(*) filter (where deleted_at is null and projection_id is null) as waiting from flowme_private.tu_anchor_series_v1;
rollback;
`;

const write = (dir, name, text) => fs.writeFileSync(path.join(root, 'supabase', dir, name), text);
write('migrations', NAME + '.sql', migration);
write('rollback', NAME + '.sql', rollback);
write('operator', NAME + '_verify.sql', verify);
for (const f of fns) console.log(f.sig, f.from ?? '-', 'before', f.base ?? '(absent)', 'after', f.applied);
