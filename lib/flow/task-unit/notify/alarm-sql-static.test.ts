// 시각 알림 r3: the SQL drafts (00 precheck, 01·02·03 migrations, 80 verify, 90 rollback) read as text. Nothing here runs SQL.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8').replace(/\r/g, '');
const md5 = (text: string) => createHash('md5').update(text, 'utf8').digest('hex');
const M01 = read('supabase/migrations/20261207100000_flowme_tu_alarm_repeat_v1.sql');
const M02 = read('supabase/migrations/20261207110000_flowme_tu_alarm_wire_v1.sql');
const M03 = read('supabase/migrations/20261207120000_flowme_tu_alarm_dispatch_v1.sql');
const P00 = read('supabase/operator/20261207100000_flowme_tu_alarm_n1n2_precheck.sql');
const V80 = read('supabase/operator/20261207120000_flowme_tu_alarm_n1n2_verify.sql');
const R90 = read('supabase/rollback/20261207120000_flowme_tu_alarm_n1n2.sql');

/** Every function body (what pg_proc.prosrc holds, CR removed) by "schema.name(arg types)". */
function bodies(src: string): Map<string, string> {
  const out = new Map<string, string>(), re = /create (?:or replace )?function\s+([a-z0-9_.]+)\s*\(([^)]*)\)/gi;
  for (let m; (m = re.exec(src));) {
    const at = src.slice(m.index).search(/\bas\s+\$[a-z_]*\$/i);
    if (at < 0) continue;
    const from = m.index + at, tag = /\$[a-z_]*\$/i.exec(src.slice(from))![0];
    const open = src.indexOf(tag, from) + tag.length, close = src.indexOf(tag, open);
    const args = m[2].split(',').map(a => a.trim().replace(/\s+/g, ' ')).filter(Boolean)
      .map(a => (a.split(' ').length > 1 ? a.split(' ').slice(1).join(' ') : a).toLowerCase()).join(',');
    out.set(m[1] + '(' + args + ')', src.slice(open, close));
    re.lastIndex = close + tag.length;
  }
  return out;
}
const pins = (src: string) => [...src.matchAll(/\('([a-z0-9_.]+\([^']*\))',\s*'([0-9a-f]{32})'\)/g)].map(m => [m[1], m[2]] as const);

test('r3 규칙 1 (추가 1): 02 patches the 11/26 writer into exactly the pinned body, with the time mark', () => {
  const base = read('supabase/migrations/20261126160000_flowme_tu_repeat_extras_v1.sql');
  const start = base.indexOf('create or replace function flowme_private.tu_dispatch_stage3(op jsonb, mark jsonb)');
  const open = base.indexOf('$body$', start) + 6, body = base.slice(open, base.indexOf('$body$', open));
  assert.equal(md5(body), '25dd38209b311797ba0020bc5760665c');
  let next = body, pieces = 0;
  for (const m of M02.matchAll(/\(\$anchor\$([\s\S]*?)\$anchor\$,\s*\$add\$([\s\S]*?)\$add\$\)/g)) {
    pieces++;
    assert.equal(next.split(m[1]).length, 2, 'each anchor once');
    next = next.split(m[1]).join('/* FLOWME-ALARM-02-BEGIN */\n' + m[2] + '/* FLOWME-ALARM-02-END */\n' + m[1]);
  }
  assert.equal(pieces, 9);
  assert.equal(md5(next), '6904f43bf34e4d7805321f6cddec379c');
  assert.ok(M02.includes("'6904f43bf34e4d7805321f6cddec379c'"), '02 checks its own result');
  assert.ok(next.includes("patch ? 'time'") && next.includes("(fresh->>'time')::time is distinct from (patch->>'time')::time"));
  // The stamp rule: an unchanged typed record tuple keeps the old author/time (규칙 1).
  assert.ok(next.includes('done_item_ids'));
  // r4 원칙 1 (안 B): a writer is trusted only on a v:2 mark; any other mark, or the round's pin, is judged by version alone.
  const trust = "(prior_mark->>'s')::numeric > (op->>'base')::numeric\n               and (prior_mark->'v' is distinct from '2'::jsonb or prior_mark->'d' is distinct from to_jsonb(device))";
  assert.ok(next.includes(trust), 'occ.put field rule');
  assert.ok(next.includes(trust.replace('\n               ', '\n             ')), 'settings.set key rule');
  assert.ok(next.includes("foreach text_field in array array['notify_off','title_snapshot','memo','time','own_values'] loop"));
  assert.ok(next.includes("then text_marks->text_field else text_marks->'pin' end;") && next.includes("then saved->('~' || field) else saved->'~pin' end;"));
  assert.ok(!next.includes("jsonb_build_object('time', jsonb_build_object('s', old->'seq', 'd', old->'device_id'))"), 'no mark is made up from the row writer');
  assert.ok(next.includes("text_marks#>'{record,v}' is distinct from '2'::jsonb"), 'an unmarked record is judged by version');
  assert.equal(next.split("jsonb_set(fresh, '{ext,textMarks,record}', jsonb_build_object('s', mark->'s', 'd', device, 'v', 2), true)").length, 3);
  // A PL/pgSQL IF ends its condition at the first THEN outside parentheses: a CASE in a condition sits in parentheses.
  for (const line of next.split('\n')) if (/^\s*(if|elsif)\s+case\b/i.test(line)) assert.fail('IF … CASE without parentheses: ' + line.trim());
  assert.equal(V80.includes("('flowme_private.tu_dispatch_stage3(jsonb,jsonb)', '6904f43bf34e4d7805321f6cddec379c')"), true);
});

test('r3 (P1-3): 01 keeps a split day\'s muted leftover round like the app (own_values null-safe, notify_off)', () => {
  assert.ok(M01.includes("and not coalesce(jsonb_typeof(h.ext->'own_values') in ('object', 'array') and h.ext->'own_values' not in ('{}'::jsonb, '[]'::jsonb), false)"));
  assert.ok(M01.includes("and not coalesce(h.ext->'notify_off' = 'true'::jsonb, false)"));
});

test('r3 규칙 3: the morning summary marks a device done only after its send was tried; lost replies are resumable', () => {
  const b = bodies(M03);
  const prepare = b.get('flowme_private.tu_alarm_prepare_v1(uuid)')!, finish = b.get('flowme_private.tu_alarm_finish_v1(uuid,text)')!;
  assert.ok(!/last_sent_on\s*=/.test(prepare), 'prepare never marks the day');
  assert.ok(prepare.includes("coalesce(p.last_sent_on,'-infinity'::date)>=l.round_day"));
  assert.ok(prepare.includes('if l.legacy = live then'), 'a row goes out only on the path that queued it');
  assert.ok(finish.includes("'unsent'") && finish.includes('attempts=greatest(attempts-1,0)'));
  assert.ok(/if l\.kind='morning' and next_state<>'queued' then\s+update flowme_private\.tu_push_v1 set last_sent_on=l\.round_day/.test(finish));
  const take = b.get('flowme_private.tu_alarm_take_v1(integer,uuid)')!;
  assert.ok(take.includes('where l.lease_claim=claim and l.state=\'leased\' and l.lease_until>statement_timestamp()'), 'same claim, same rows');
  assert.ok(take.includes('l.legacy = not live'));
  const enqueue = b.get('flowme_private.tu_alarm_legacy_enqueue_v1(date)')!;
  assert.ok(enqueue.includes("here::time<time '08:00' or here::time>=time '08:05'") && enqueue.includes("f.morning_time=time '08:00'"));
  assert.ok(enqueue.includes("where old.state='stale' and old.attempts=0"), 'a row never sent can be queued again');
  assert.ok(!/legacy_claim/.test(M03 + V80 + R90), 'the claim-first function is gone everywhere');
  const sweep = b.get('flowme_private.tu_alarm_sweep_v1()')!;
  assert.ok(sweep.includes("s.kind='morning' and s.state='unknown'"), 'an expired posting row was tried: marked');
});

test('r3 규칙 5: 32 rows per call (16 at once, two rounds), at most 8 calls; prune keeps 30 days at most (P2-3)', () => {
  const b = bodies(M03);
  assert.ok(b.get('flowme_private.tu_alarm_tick_v1(text)')!.includes('calls:=least(8,(ready+31)/32);'));
  assert.ok(b.get('flowme_private.tu_alarm_tick_v1(text)')!.includes('and not legacy'));
  assert.ok(b.get('flowme_private.tu_alarm_prune_v1()')!.includes("interval '29 days'"));
});

test('r3 규칙 6: no path deletes an account\'s every subscription or a renewed one', () => {
  const b = bodies(M03), old = bodies(read('supabase/migrations/20261123090000_flowme_tu_morning_push_v1.sql'));
  // 03 replaces exactly the 11/23 bodies it pins.
  assert.equal(md5(old.get('flowme_private.tu_push_remove_v1(text)')!), '5c92570363aab83ca44268d54c51b2ae');
  assert.equal(md5(old.get('flowme_private.tu_push_drop_v1(jsonb)')!), 'df9593b673c7d569e1ef97b720e8218e');
  for (const digest of ['5c92570363aab83ca44268d54c51b2ae', 'df9593b673c7d569e1ef97b720e8218e']) {
    assert.ok(M03.includes("'" + digest + "'") && P00.includes("'" + digest + "'"));
  }
  const remove = b.get('flowme_private.tu_push_remove_v1(text)')!, drop = b.get('flowme_private.tu_push_drop_v1(jsonb)')!;
  assert.ok(remove.includes(`if target is null then return '{"ok":false,"reason":"endpoint-required"}'::jsonb; end if;`));
  assert.ok(!remove.includes('target is null or'), 'the all-devices delete is gone');
  assert.ok(drop.includes('p.updated_at = x.version') && drop.includes("g->>'version' ~"), 'only at the version it was sent to');
  assert.ok(M03.includes("is distinct from '" + md5(remove) + "'") && M03.includes("is distinct from '" + md5(drop) + "'"));
  // 90 keeps them (no restore), and checks they are the hardened ones when 03 is there.
  assert.ok(!/create (or replace )?function flowme_private\.tu_push_(remove|drop)_v1/.test(R90));
  assert.ok(R90.includes(md5(remove)) && R90.includes(md5(drop)));
});

test('r3 (추가 6): switching on only between 00:00 and 05:50 KST', () => {
  const sw = bodies(M03).get('flowme_private.tu_alarm_switch_v1(boolean)')!;
  assert.ok(sw.includes("here time := (statement_timestamp() at time zone 'Asia/Seoul')::time;"));
  assert.ok(/if not turn_on then return; end if;\s+if here>=time '05:50' then raise exception 'HOLD: turn on between 00:00 and 05:50 KST'; end if;/.test(sw));
});

test('r3 규칙 2 and 추가 3·5: 90 keeps 02, locks before it checks, and stops on item 6 in any form', () => {
  assert.ok(!R90.includes('restore_writer') && !R90.includes('FLOWME-ALARM-02-BEGIN'), '02 is never taken out');
  for (const kept of ['tu_alarm_matches_v1', 'tu_alarm_day_check_v1', 'tu_alarm_month_day_v1', 'tu_alarm_lunar_v1', 'tu_alarm_occ_day_ix_v1', 'tu_alarm_round_done_ix_v1'])
    assert.ok(!new RegExp('drop (function|index) if exists[^;]*' + kept).test(R90), kept + ' stays (02 uses the matcher)');
  assert.ok(R90.includes('drop function if exists flowme_private.tu_alarm_rounds_v1(uuid,date,date);'));
  const verify = R90.slice(R90.indexOf('do $verify_before_removal$'), R90.indexOf('$verify_before_removal$;'));
  const lock = verify.indexOf('lock table flowme_private.tu_push_v1 in share row exclusive mode;');
  assert.ok(lock > 0 && lock < verify.indexOf('alarm_timed_enabled'), 'consents are read after writes are blocked');
  assert.ok(verify.includes("if has_03 then lock table flowme_private.tu_alarm_log_v1 in share row exclusive mode; end if;"));
  const item6 = verify.indexOf("in ('cc4eb79b093e8570ee0561474e17771d','645453af51ad52c144485fba3aa76e07')");
  assert.ok(item6 > 0 && item6 < lock, 'item 6 alone or on top: HOLD before anything');
  // 00 lets item 6 go first (with a notice), as 03 does.
  assert.ok(P00.includes("('flowme_private.tu_account_clear_v1()','2d59b4fad4cf3330c85e4b3e1646c485','645453af51ad52c144485fba3aa76e07')"));
  assert.ok(P00.includes("THEN 'PASS_ITEM6'") && P00.includes('RAISE NOTICE \'PASS_ITEM6'));
});

test('r3: every 80/90 pin is the body in 01/03 (and the switch pin in 90 part 1)', () => {
  const all = new Map([...bodies(M01), ...bodies(M03)]);
  for (const [file, src] of [['80', V80], ['90', R90]] as const) {
    for (const [sig, digest] of pins(src)) {
      const body = all.get(sig);
      if (body) assert.equal(md5(body), digest, file + ' ' + sig);
    }
  }
  for (const sig of all.keys()) assert.ok(V80.includes("'" + sig + "'"), '80 pins ' + sig);
  const sw = md5(all.get('flowme_private.tu_alarm_switch_v1(boolean)')!);
  assert.ok(R90.includes("if m is distinct from '" + sw + "' then raise exception 'HOLD: switch drift'"));
});
