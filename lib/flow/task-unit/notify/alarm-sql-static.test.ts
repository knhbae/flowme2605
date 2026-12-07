// 시각 알림 r3: the SQL drafts (00 precheck, 01·02·03 migrations, 80 verify, 90 rollback) read as text. Nothing here runs SQL.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MEMO_TRIM_CHARS } from '../repeat/memo';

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

test('r4 원칙 5 (P1-3): a round is read on its own start day, and memos are trimmed of the same 25 characters as the app', () => {
  // The app's set is exactly what JS trim removes …
  const trimmed = [...Array(0x10000).keys()].filter(i => String.fromCharCode(i).trim() === '').map(i => String.fromCharCode(i)).join('');
  assert.equal(MEMO_TRIM_CHARS, trimmed);
  // … and 01 btrims the same characters, spelled as \uXXXX.
  const sql = /cross join \(select E'((?:\\u[0-9A-F]{4})+)'::text as chars\) ws/.exec(M01);
  assert.ok(sql, '01 names its trim set once');
  assert.equal(sql![1].split('\\u').slice(1).map(h => String.fromCharCode(parseInt(h, 16))).join(''), MEMO_TRIM_CHARS);
  assert.equal(M01.match(/btrim\(/g)?.length, 5);
  assert.equal(M01.match(/btrim\([a-z.]+, ws\.chars\)/g)?.length, 5);
  // 03: the start day, not the computing day, is the round's reference day.
  assert.ok(M03.includes('flowme_private.tu_alarm_items_v1(a.owner_id,d.start_local::date,d.start_local::date,d.start_local::time)'));
  assert.ok(!M03.includes('d.start_local::date,local_slot::date'));
});

test('r4 원칙 2: a device is marked sent for the day only when the push service took it; sending is marked right before', () => {
  const b = bodies(M03);
  const prepare = b.get('flowme_private.tu_alarm_prepare_v1(uuid)')!, finish = b.get('flowme_private.tu_alarm_finish_v1(uuid,text)')!;
  const sending = b.get('flowme_private.tu_alarm_sending_v1(uuid)')!;
  assert.ok(!/last_sent_on\s*=/.test(prepare), 'prepare never marks the day');
  assert.ok(!prepare.includes("state='posting'") && !prepare.includes('attempts=attempts+1'), 'prepare leaves the row leased (an Edge that stops gets it back)');
  assert.ok(sending.includes("set state='posting',attempts=attempts+1") && sending.includes("state='leased' and lease_until>clock_timestamp()"));
  assert.ok(prepare.includes("coalesce(p.last_sent_on,'-infinity'::date)>=l.round_day"));
  assert.ok(prepare.includes('if l.legacy = live then'), 'a row goes out only on the path that queued it');
  assert.ok(finish.includes("'unsent'") && finish.includes("attempts=case when l.state='leased' then attempts else greatest(attempts-1,0) end"));
  assert.ok(finish.includes("if l.state='leased' and outcome<>'failed' then return false; end if;"));
  assert.ok(/if l\.kind='morning' and next_state='accepted' then\s+update flowme_private\.tu_push_v1 set last_sent_on=l\.round_day/.test(finish));
  assert.equal(M03.match(/set last_sent_on\s*=/g)?.length, 1, 'only finish(accepted) writes the day');
  const take = b.get('flowme_private.tu_alarm_take_v1(integer,uuid)')!;
  const lock = take.indexOf("pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('flowme-alarm-take:'||claim::text,0));");
  assert.ok(lock > 0 && lock < take.indexOf('where l.lease_claim=claim'), 'a second take of a claim waits for the first, then sees its rows');
  assert.ok(take.includes('where l.lease_claim=claim and l.state=\'leased\' and l.lease_until>statement_timestamp()'), 'same claim, same rows');
  assert.ok(take.includes('l.legacy = not live'));
  const enqueue = b.get('flowme_private.tu_alarm_legacy_enqueue_v1(date)')!;
  assert.ok(enqueue.includes("here::time<time '08:00' or here::time>=time '08:05'") && enqueue.includes("f.morning_time=time '08:00'"));
  assert.ok(enqueue.includes("where old.state='stale' and old.attempts=0"), 'a row never sent can be queued again');
  assert.ok(enqueue.includes('return flowme_private.tu_alarm_legacy_left_v1(today,added);'), 'each call says how many are left');
  assert.ok(b.get('flowme_private.tu_alarm_legacy_left_v1(date,integer)')!.includes("l.state in ('queued','leased','posting')"));
  assert.ok(!/legacy_claim/.test(M03 + V80 + R90), 'the claim-first function is gone everywhere');
  assert.ok(!b.get('flowme_private.tu_alarm_sweep_v1()')!.includes('last_sent_on'), 'an expired row is never marked sent');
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
  assert.ok(P00.includes("('flowme_private.tu_account_clear_v1()','2d59b4fad4cf3330c85e4b3e1646c485','645453af51ad52c144485fba3aa76e07',NULL)"));
  assert.ok(P00.includes("THEN 'PASS_ITEM6'") && P00.includes('RAISE NOTICE \'PASS_ITEM6'));
});

test('r4 원칙 7 (새 위험 2, 추가 4): off deletes only that subscription (endpoint and both keys), preview or not', () => {
  const device = bodies(M03).get('flowme_private.tu_alarm_device_v1(text,jsonb)')!;
  const remove = device.slice(device.indexOf("if action='remove' then"), device.indexOf('if not flowme_private.tu_push_preview_internal_v1(actor) then return', device.indexOf("if action='remove' then")));
  assert.ok(remove.length > 0 && device.indexOf("if action='remove' then") < device.lastIndexOf('if not flowme_private.tu_push_preview_internal_v1(actor)'), 'remove is answered before the preview check');
  assert.ok(remove.includes("if sub->>'p256dh' is null or sub->>'auth' is null then return '{\"ok\":false,\"reason\":\"endpoint-required\"}'; end if;"));
  assert.ok(remove.includes("where b.owner_id=actor and b.endpoint=target and b.p256dh=sub->>'p256dh' and b.auth=sub->>'auth';"));
  assert.ok(!device.replace(/--[^\n]*/g, '').includes('tu_push_remove_v1'), 'the endpoint-only 11/23 remove is not used by the new route');
});

test('r4 원칙 8 (추가 6): on the day the switch goes on, a morning time already past is sent once at switch-on', () => {
  const due = bodies(M03).get('flowme_private.tu_alarm_due_v1(text,timestamptz,uuid)')!;
  assert.ok(due.includes('since timestamptz := (select c.enabled_at from flowme_private.tu_alarm_control_v1 c where c.singleton and c.enabled);'));
  assert.ok(due.includes('cross join lateral (select t.at_time<=since and d.day=since_day as late) k'));
  assert.ok(due.includes("and n.due_at>slot-case when k.late then interval '15 minutes' else interval '5 minutes' end and n.due_at<=slot"));
  assert.ok(M03.includes('enabled_at timestamptz\n);') && bodies(M03).get('flowme_private.tu_alarm_switch_v1(boolean)')!.includes('enabled_at=statement_timestamp() where singleton;'));
  assert.ok(V80.includes("('tu_alarm_control_v1','enabled_at','timestamptz',false)") && V80.includes('AS first_day_catch_up'));
  // The same rule as a table (minutes of the KST day; ticks every 5 minutes; a device takes one summary a day).
  const at = (hm: string) => +hm.slice(0, 2) * 60 + +hm.slice(3);
  const sentAt = (saved: string, since: string | null) => {
    const s = since === null ? null : at(since), m = at(saved);
    for (let tick = 0; tick < 24 * 60; tick += 5) {
      if (s !== null && tick < s) continue; // the new schedule runs from the switch on
      const late = s !== null && m <= s;
      if (late ? s! > tick - 15 && s! <= tick : m > tick - 5 && m <= tick) return tick;
    }
    return null;
  };
  const hm = (t: number | null) => t === null ? null : String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  const table: [string, string | null, string | null][] = [
    ['04:30', '05:40', '05:40'], // saved before 06:00 on an old screen, switched on at 05:40: sent at once (first tick 05:40)
    ['04:30', '05:41', '05:45'], ['05:42', '05:41', '05:45'], // passed before switch-on, or between it and the first tick
    ['06:00', '05:41', '06:00'], ['07:32', '05:41', '07:35'], ['08:00', '05:41', '08:00'], // later times: their own tick
    ['04:30', null, '04:30'], // a later day (or switched on another day): the normal window
  ];
  for (const [saved, since, want] of table) assert.equal(hm(sentAt(saved, since)), want, saved + ' / ' + since);
});

/** A small PL/pgSQL condition scanner: an IF/ELSIF condition ends at the first THEN outside parentheses, so a CASE there
 * cuts it short (Codex r3 추가 3·5). Comments and quoted text are removed first; DDL "if [not] exists" is not a condition. */
function ifWithBareCase(sql: string): string[] {
  const src = sql.replace(/--[^\n]*/g, '').replace(/'(?:[^']|'')*'/g, "''").toLowerCase();
  const bad: string[] = [];
  for (const m of src.matchAll(/\b(elsif|if)\b(?!\s+(not\s+)?exists\b)/g)) {
    if (/\bend\s*$/.test(src.slice(Math.max(0, m.index! - 8), m.index!))) continue;
    let depth = 0, i = m.index! + m[0].length;
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      else if (depth === 0 && /\bthen\b/y.test(src.slice(i, i + 5)) && /\W/.test(src[i - 1])) break;
    }
    const cond = src.slice(m.index!, i);
    let d = 0, k = 0;
    for (; k < cond.length; k++) {
      const c = cond[k];
      if (c === '(' || c === '[') d++; else if (c === ')' || c === ']') d--;
      else if (d === 0 && cond.startsWith('case', k) && /\W/.test(cond[k - 1]) && /\W/.test(cond[k + 4] ?? ' ')) { bad.push(cond.trim().slice(0, 120)); break; }
    }
  }
  return bad;
}

test('r4 원칙 9 (추가 3·5, 새 위험 4): 90 parses past its checks, and a reinstall after part 2 takes what 90 kept', () => {
  // The scanner catches the r3 line …
  const r3 = "if (select md5(x) from pg_proc where oid=1)\n is distinct from case when has_03 then 'a' else 'b' end then\n raise exception 'x'; end if;";
  assert.equal(ifWithBareCase(r3).length, 1);
  assert.equal(ifWithBareCase("if x is distinct from (case when y then 'a' else 'b' end) then null; end if;").length, 0);
  // … and finds none in any alarm file.
  for (const [name, src] of [['00', P00], ['01', M01], ['02', M02], ['03', M03], ['80', V80], ['90', R90]] as const)
    assert.deepEqual(ifWithBareCase(src), [], name);
  const verify = R90.slice(R90.indexOf('do $verify_before_removal$'), R90.indexOf('$verify_before_removal$;'));
  assert.ok(verify.includes("if push_now is distinct from array['473a36186cac836ba5666cec281963f4','af4a41bc6e443a95826654fc58f57997']"));
  // Reinstall: 00 reports the kept fingerprints as PASS_REINSTALL, 01 recreates its kept helpers in place, 02 is a no-op on
  // its own result, 03 takes its own hardened push bodies.
  const next = '6904f43bf34e4d7805321f6cddec379c';
  assert.ok(M02.includes("next_md5 constant text := '" + next + "';") && M02.includes('if current_hash = next_md5 then return; end if;'));
  assert.ok(P00.includes("'25dd38209b311797ba0020bc5760665c',NULL,'" + next + "'") && P00.includes("THEN 'PASS_REINSTALL'"));
  for (const digest of ['473a36186cac836ba5666cec281963f4', 'af4a41bc6e443a95826654fc58f57997']) {
    assert.ok(P00.includes(",NULL,'" + digest + "')"), '00 ' + digest);
    assert.ok(M03.slice(0, M03.indexOf('$guard$;')).includes("'" + digest + "'"), '03 guard ' + digest);
  }
  const b01 = bodies(M01);
  for (const sig of ['flowme_private.tu_alarm_lunar_v1(integer,integer,integer,boolean)', 'flowme_private.tu_alarm_month_day_v1(jsonb,date)',
    'flowme_private.tu_alarm_day_check_v1(uuid,jsonb,date,boolean)', 'flowme_private.tu_alarm_matches_v1(uuid,jsonb,date)']) {
    const digest = md5(b01.get(sig)!);
    assert.ok(M01.slice(0, M01.indexOf('$reinstall$;')).includes("('" + sig + "','" + digest + "')"), '01 guard ' + sig);
    assert.ok(P00.includes("('" + sig + "','" + digest + "')"), '00 kept ' + sig);
    assert.ok(M01.includes('create or replace function ' + sig.slice(0, sig.indexOf('(') + 1)), sig);
  }
  assert.ok(M01.includes('create index if not exists tu_alarm_occ_day_ix_v1 on') && M01.includes('create index if not exists tu_alarm_round_done_ix_v1 on'));
  assert.ok(/create function flowme_private\.tu_alarm_rounds_v1\(/.test(M01), '90 drops the round lookup: it is created fresh');
  // 90 drops every function 03 makes (none left behind for a reinstall to trip on).
  const drops = [...R90.matchAll(/drop function if exists ([^;]*);/g)].map(m => m[1]).join(',').replace(/\s+/g, '');
  for (const sig of bodies(M03).keys()) {
    if (/tu_push_(remove|drop)_v1/.test(sig)) continue;
    assert.ok(drops.includes(sig), '90 drops ' + sig);
  }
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
