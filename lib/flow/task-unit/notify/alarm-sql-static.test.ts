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

test('r5 원칙 1·3 (Codex r4 P0-1, P1-6, P1-7, P1-9): one tick, a ledger keyed by account + endpoint, sending re-checks before the mark', () => {
  const b = bodies(M03);
  const prepare = b.get('flowme_private.tu_alarm_prepare_v1(uuid)')!, finish = b.get('flowme_private.tu_alarm_finish_v1(uuid,text)')!;
  const sending = b.get('flowme_private.tu_alarm_sending_v1(uuid)')!, ready = b.get('flowme_private.tu_alarm_ready_v1(flowme_private.tu_alarm_log_v1,timestamptz)')!;
  assert.ok(!/last_sent_on|\blegacy\b|enabled_at|old_job_id|old_command/.test(M03.replace(/--[^\n]*/g, '').replace(/\$legacy_cron\$/g, '')),
    'no 08:00 compat path, no day mark, no first-day catch-up, no kept 11/23 job');
  assert.ok(!prepare.includes("state='posting'") && !prepare.includes('attempts=attempts+1'), 'prepare leaves the row leased (an Edge that stops gets it back)');
  // prepare and sending run the same check now; sending also compares the subscription version prepare handed out.
  assert.ok(prepare.includes('select * into r from flowme_private.tu_alarm_ready_v1(l,clock_timestamp());'));
  assert.ok(sending.includes('select * into r from flowme_private.tu_alarm_ready_v1(l,clock_timestamp());'));
  assert.ok(sending.includes("if r.verdict<>'ok' or r.sub_version is distinct from l.subscription_version\n     or md5(r.body::text) is distinct from l.prepared_digest then"));
  assert.ok(sending.indexOf('tu_alarm_ready_v1') < sending.indexOf("set state='posting',attempts=attempts+1"), 'checked before the mark');
  assert.ok(sending.includes("state='leased' for update") && sending.includes('l.lease_until<=clock_timestamp() or l.expires_at<=clock_timestamp()'));
  assert.ok(ready.includes('md5(p.endpoint)::uuid<>l.endpoint_key') && ready.includes('x.fire_at=l.fire_at'), 'same browser, same task at the same time (done, deleted or muted: gone)');
  assert.ok(ready.includes('flowme_private.tu_alarm_quiet_v1((now_at at time zone') , 'the quiet hours as set now');
  assert.ok(finish.includes("'unsent'") && finish.includes("attempts=case when l.state='leased' then attempts else greatest(attempts-1,0) end"));
  assert.ok(finish.includes("if l.state='leased' and outcome<>'failed' then return false; end if;"));
  // The ledger key: account + endpoint, so switching the same browser off and on (a new device UUID) is the same row.
  assert.ok(M03.includes('endpoint_key uuid not null') && M03.includes('primary key (owner_id,endpoint_key,kind,item_key,round_day,start_min)'));
  const tick = b.get('flowme_private.tu_alarm_tick_v1()')!;
  assert.ok(tick.includes("from (select * from flowme_private.tu_alarm_due_v1('morning',tick,null)\n          union all select * from flowme_private.tu_alarm_due_v1('timed',tick,null)) d"), 'the morning summary and the timed alarm, one tick');
  assert.ok(tick.includes('on conflict(owner_id,endpoint_key,kind,item_key,round_day,start_min) do update') && tick.includes("and old.state in ('queued','leased','quiet','stale') and old.attempts=0;"),
    'a row that reached the push service is never queued again');
  const take = b.get('flowme_private.tu_alarm_take_v1(integer,uuid)')!;
  const lock = take.indexOf("pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('flowme-alarm-take:'||claim::text,0));");
  assert.ok(lock > 0 && lock < take.indexOf('where l.lease_claim=claim'), 'a second take of a claim waits for the first, then sees its rows');
  assert.ok(take.includes('where l.lease_claim=claim and l.state=\'leased\' and l.lease_until>statement_timestamp()'), 'same claim, same rows');
  assert.ok(take.includes('if claim is null or not flowme_private.tu_alarm_enabled_v1() then return; end if;'), 'switch off: nothing taken');
  assert.ok(!/legacy_claim|legacy_enqueue|legacy_left/.test(M03 + V80 + R90), 'the compat functions are gone everywhere');
});

test('r3 규칙 5: 32 rows per call (16 at once, two rounds), at most 8 calls; prune keeps 30 days at most (P2-3)', () => {
  const b = bodies(M03);
  assert.ok(b.get('flowme_private.tu_alarm_tick_v1()')!.includes('calls:=least(8,(ready+31)/32);'));
  assert.ok(b.get('flowme_private.tu_alarm_prune_v1()')!.includes("interval '29 days'"));
});

test('r5 원칙 1 (Codex r4 P0-1, P1-13): 03 removes the 11/23 cron; the switch makes or drops the one tick; 90 never brings 11/23 back', () => {
  const guard = M03.slice(M03.indexOf('do $legacy_cron$'), M03.indexOf('$legacy_cron$;', M03.indexOf('do $legacy_cron$') + 20));
  assert.ok(guard.includes("select * into job from cron.job where jobname='flowme-morning-push';"));
  assert.ok(guard.includes("md5(replace(job.command,chr(13),''))<>'1f43cd1459ef24d0cb5765a04ebd6ecc'") && guard.includes('perform cron.unschedule(job.jobid);'));
  assert.ok(M03.indexOf('do $legacy_cron$') < M03.indexOf('commit;'), 'in the same transaction as the rest of 03');
  const sw = bodies(M03).get('flowme_private.tu_alarm_switch_v1(boolean)')!;
  assert.ok(sw.includes("cmd constant text := 'select flowme_private.tu_alarm_tick_v1();';"));
  assert.ok(sw.includes("if exists(select from cron.job where jobname='flowme-morning-push') then"), 'the 11/23 job back: HOLD');
  assert.ok(sw.includes("perform cron.schedule('flowme-alarm-tick','* * * * *',cmd);") && sw.includes('perform cron.unschedule(job.jobid);'));
  assert.ok(!sw.includes('alter_job') && !M03.includes('cron.alter_job'), 'no 11/23 job is kept to switch back to');
  assert.ok(!/cron\.schedule\('flowme-morning-push'|alter_job/.test(R90.replace(/--[^\n]*/g, '')), '90 schedules nothing');
  assert.ok(R90.includes("exists(select from cron.job where jobname in ('flowme-alarm-tick','flowme-morning-push'))"), 'part 2: no alarm job at all');
  assert.ok(!/ALARM_ONCE_WRITE|구 Edge|11\/23 판으로 되돌린다/.test(R90), 'no app or Edge return to 11/23 in the procedure');
  // 80: off = nothing sent, on = one tick; the 11/23 job or any other sender: HOLD.
  assert.ok(V80.includes("'PASS_OFF_NOTHING_SENT'") && V80.includes("'PASS_ON_ONE_TICK'"));
  assert.ok(!V80.includes('PASS_LEGACY_SCHEDULE') && !V80.includes('first_day_catch_up'));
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

test('r5 원칙 4 (Codex r4 P1-3, P1-8): no first-day catch-up — a time already past on the day the switch goes on is not sent', () => {
  const due = bodies(M03).get('flowme_private.tu_alarm_due_v1(text,timestamptz,uuid)')!;
  assert.ok(!/since|late\b|interval '15 minutes'/.test(due), 'one window for every day');
  assert.ok(due.includes("and t.at_time>slot-interval '5 minutes' and t.at_time<=slot"), 'the morning summary: from its time, for 5 minutes');
  assert.ok(!V80.includes('first_tick_late'), '80 has no first-day check left');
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

test('r5 P2-18 (Codex r4): 00 and 80 compare whole index definitions, and they say what 01/03 create', () => {
  const norm = (s: string) => s.toLowerCase().replace(/::text/g, '').replace(/"/g, '').replace(/[\s()]/g, '').replace(/=anyarray\[([^\]]*)\]/g, 'in$1');
  const made = new Map<string, string>();
  for (const m of (M01 + M03).matchAll(/create index (?:if not exists )?([a-z0-9_]+) on (flowme_private\.[a-z0-9_]+)\s*\(([^;]*);/g))
    made.set(m[1], norm(m[2] + '(' + m[3]));
  const defs = [...V80.matchAll(/\('([a-z0-9_]+)','[a-z0-9_]+','(CREATE INDEX [^\n]*?)'\)[,)]/g)].map(m => [m[1], m[2].replace(/''/g, "'")] as const);
  assert.equal(defs.length, 10);
  assert.deepEqual(defs.map(d => d[0]).sort(), [...made.keys()].sort(), 'every index 01/03 make');
  for (const [name, def] of defs) {
    assert.ok(def.startsWith('CREATE INDEX ' + name + ' ON flowme_private.') && def.includes(' USING btree ('), name);
    assert.equal(norm(def.replace('CREATE INDEX ' + name + ' ON ', '').replace(' USING btree ', '')), made.get(name), name);
  }
  assert.ok(V80.includes('AND pg_get_indexdef(i.indexrelid)=ins.def'));
  // 00: the two indexes 90 keeps, the same text.
  for (const name of ['tu_alarm_occ_day_ix_v1', 'tu_alarm_round_done_ix_v1']) {
    const def = defs.find(d => d[0] === name)![1].replace(/'/g, "''");
    assert.ok(P00.includes("('" + name + "','" + def + "')"), '00 ' + name);
  }
  assert.ok(P00.includes('pg_get_indexdef(x.indexrelid)=i.def) AS ix_same') && P00.includes('same=4 AND ix=2 AND ix_same=2'));
});

test('r6 (Codex r5 5): a body recomputed in sending that differs from the one prepare handed out closes the round, no POST', () => {
  const b = bodies(M03);
  const prepare = b.get('flowme_private.tu_alarm_prepare_v1(uuid)')!, sending = b.get('flowme_private.tu_alarm_sending_v1(uuid)')!;
  assert.ok(M03.includes('  prepared_digest text,'), 'the ledger keeps the digest, not the body');
  assert.ok(prepare.includes('set subscription_version=r.sub_version,prepared_digest=md5(r.body::text) where lease_token=token;'));
  assert.ok(prepare.indexOf('prepared_digest=md5(r.body::text)') < prepare.indexOf("'content',r.body"), 'stored before the body leaves');
  const cond = sending.slice(sending.indexOf("if r.verdict<>'ok'"), sending.indexOf("set state='posting'"));
  assert.ok(cond.includes('md5(r.body::text) is distinct from l.prepared_digest') && cond.includes('return false;'), 'differs: closed, sending answers false');
  assert.ok(cond.includes("else 'stale' end"), 'closed as stale (that day is skipped)');
  // The recomputed body depends on the row and the data only (no clock), so an unchanged round matches.
  const due = b.get('flowme_private.tu_alarm_due_v1(text,timestamptz,uuid)')!;
  assert.ok(!/clock_timestamp|statement_timestamp|now\(\)/.test(due), 'the body is the same when nothing changed');
});

test('r6 (Codex r5 6): with the switch off the test push sends nothing, and 80 OFF checks that path', () => {
  const device = bodies(M03).get('flowme_private.tu_alarm_device_v1(text,jsonb)')!;
  const gate = "if action='test' then\n    if not flowme_private.tu_alarm_enabled_v1() then return '{\"ok\":false,\"reason\":\"not-ready\"}'; end if;";
  assert.ok(device.includes(gate), 'the switch is read first in the test branch');
  assert.ok(device.indexOf(gate) < device.indexOf("'sub',jsonb_build_object('endpoint',p.endpoint"), 'before the subscription is handed out');
  const literal = /test_gate AS \(SELECT coalesce\(bool_and\(position\(\$gate\$([\s\S]*?)\$gate\$ IN replace\(p\.prosrc,E'\\r',''\)\)>0\),false\) AS ok/.exec(V80);
  assert.ok(literal, '80 reads the gate from the live function');
  assert.equal(literal![1], gate, '80 looks for exactly the text 03 writes');
  assert.ok(V80.includes("WHEN NOT s.enabled AND n.tick_count=0 AND g.ok THEN 'PASS_OFF_NOTHING_SENT'"));
  assert.ok(V80.includes('CROSS JOIN test_gate g;'));
  // The screen says it plainly.
  const tile = readFileSync(join(process.cwd(), 'components/flow/task-unit/settings/AlarmSettings.tsx'), 'utf8');
  assert.ok(tile.includes("'not-ready': '아직 서버 준비가 끝나지 않았어요.'"), 'not-ready has a line on screen');
});

/** The tick's first-day rule (d.fire_at>=on_at) on top of the 5-minute window, as 80's fixture writes it. */
const firstDay = (due: string, on: string, tick: string) => {
  const t = (s: string) => Date.parse(s.replace(' ', 'T') + ':00Z');
  return t(due) > t(tick) - 300_000 && t(due) <= t(tick) && t(due) >= t(on);
};
test('r6 (Codex r5 7): a send time before the switch-on time is not sent — 04:30 summary, on at 04:30/04:31, tick 04:32', () => {
  assert.equal(firstDay('2026-12-08 04:30', '2026-12-08 04:31', '2026-12-08 04:32'), false, 'on at 04:31: nothing that day');
  assert.equal(firstDay('2026-12-08 04:30', '2026-12-08 04:30', '2026-12-08 04:32'), true, 'on at 04:30: one');
  assert.equal(firstDay('2026-12-09 04:30', '2026-12-08 04:31', '2026-12-09 04:32'), true, 'the next day: one');
  const b = bodies(M03), tick = b.get('flowme_private.tu_alarm_tick_v1()')!, sw = b.get('flowme_private.tu_alarm_switch_v1(boolean)')!;
  assert.ok(M03.includes('  turned_on_at timestamptz,'));
  assert.ok(tick.includes('select c.turned_on_at into on_at from flowme_private.tu_alarm_control_v1 c where c.singleton and c.enabled for share;'));
  assert.ok(tick.includes('and d.fire_at>=on_at'), 'the tick compares every row with the on time');
  assert.ok(sw.includes('set enabled=true,turned_on_at=statement_timestamp() where singleton;'), 'switching on stores the time');
  // 80's fixture: every row's expected value is what the tick rule gives.
  const rows = [...V80.matchAll(/\('(on_after_due|on_at_due|on_before_due|next_day)',timestamp '([^']+)',timestamp '([^']+)',timestamp '([^']+)',(true|false)\)/g)];
  assert.equal(rows.length, 4);
  for (const [, label, due, on, at, expected] of rows) assert.equal(firstDay(due, on, at), expected === 'true', label);
  assert.ok(V80.includes("CASE WHEN (due>tick-interval '5 minutes' AND due<=tick AND due>=turned_on)=expected THEN 'PASS' ELSE 'HOLD' END AS first_day_rule"));
  assert.ok(V80.includes("WHEN s.enabled AND s.turned_on_at IS NOT NULL AND n.tick_count=1"), 'ON needs the on time');
  assert.ok(V80.includes("('tu_alarm_control_v1','turned_on_at','timestamptz',false)") && V80.includes("('tu_alarm_log_v1','prepared_digest','text',false)"));
});

test('r6 (Codex r5 10): switching off deletes the delivery log, so nothing older than 30 days stays through a long OFF', () => {
  const sw = bodies(M03).get('flowme_private.tu_alarm_switch_v1(boolean)')!;
  const off = sw.slice(sw.indexOf('if turn_on then return; end if;'), sw.indexOf('else', sw.indexOf('if turn_on then return; end if;')));
  assert.ok(off.includes('perform cron.unschedule(job.jobid);') && off.includes('update flowme_private.tu_alarm_control_v1 set enabled=false where singleton;'));
  assert.ok(off.includes('delete from flowme_private.tu_alarm_log_v1;'), 'the whole log goes with the switch');
  assert.ok(!sw.includes("set state='stale'"), 'no rows kept as stale');
  // The only writer of the log is the tick, which the switch removes; the prune keeps 29 days while it runs.
  const writers = [...M03.matchAll(/insert into flowme_private\.tu_alarm_log_v1/g)].length;
  assert.equal(writers, 1);
  assert.ok(R90.includes("'applied: switch off, delivery log cleared'"), '90 part 1 says so');
});

test('r6 (Codex r5 11, 12): 90 part 1 ends with no alarm job at any stage; reinstall follows the first-install order', () => {
  const stop = R90.slice(R90.indexOf('do $stop$'), R90.indexOf('$stop$;'));
  const legacy = stop.indexOf("select * into job from cron.job where jobname='flowme-morning-push';");
  const sw = stop.indexOf('perform flowme_private.tu_alarm_switch_v1(false);');
  const hold = stop.indexOf("if exists(select from cron.job where jobname in ('flowme-alarm-tick','flowme-morning-push')) then");
  const pass = stop.indexOf("raise notice 'PASS_OFF_NOTHING_SENT:");
  assert.ok(legacy > 0 && legacy < sw && sw < hold && hold < pass, '11/23 job first (before 03 or after a failed 03), then the switch, then a check, then PASS');
  // r6 확인 (Codex r6 11): a role that sees only its own cron rows would find nothing and pass; it stops before anything instead,
  // with the same check 00 and 80 make.
  const visible = stop.indexOf("if row_security_active('cron.job'::regclass) then");
  assert.ok(visible > 0 && visible < legacy, 'visibility first');
  assert.ok(stop.includes("raise exception 'HOLD: cron.job is not fully visible to this role (row security); nothing was turned off';"));
  assert.ok(P00.includes("CASE WHEN NOT row_security_active('cron.job'::regclass) THEN 'PASS' ELSE 'HOLD' END AS catalog_visibility"));
  assert.ok(V80.includes("SELECT CASE WHEN row_security_active('cron.job'::regclass) OR"));
  // The 11/23 job is removed only when it is the original (same checks as 03).
  const guard = M03.slice(M03.indexOf('do $legacy_cron$'), M03.indexOf('$legacy_cron$;', M03.indexOf('do $legacy_cron$') + 20));
  for (const check of ["job.schedule<>'0 23 * * *'", "md5(replace(job.command,chr(13),''))<>'1f43cd1459ef24d0cb5765a04ebd6ecc'", 'job.database<>current_database()', 'job.username<>current_user'])
    assert.ok(stop.includes(check) && guard.includes(check), check);
  assert.ok(stop.includes("raise exception 'HOLD: 11/23 morning job differs; nothing was turned off';"));
  assert.ok(stop.includes("had_03 boolean := to_regprocedure('flowme_private.tu_alarm_switch_v1(boolean)') is not null"));
  // Reinstall: the same order as the first install, and the consent step.
  const tail = R90.slice(R90.indexOf('다시 설치는 최초 설치와 같은 순서다'));
  const order = ['00 →', '01(', '02(', '03(', '새 Edge', '80(PASS_OFF_NOTHING_SENT', 'switch(true)', '80(PASS_ON_ONE_TICK)'].map(s => tail.indexOf(s));
  assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), 'Edge → 80 OFF → switch → 80 ON: ' + order.join(','));
  assert.ok(tail.includes('이 기기에서 받기'), 'devices give their consent again');
});