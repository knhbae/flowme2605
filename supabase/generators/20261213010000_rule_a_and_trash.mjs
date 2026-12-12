// node supabase/generators/20261213010000_rule_a_and_trash.mjs [--check]
// The 12/08 migration in Git already contains P2 (e785fa25). Produce both sides from
// that file, the 12/10 event patch and the two link-update edits deployed on 12/12.
// Never run the old migrations as a substitute for these ordered corrections.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const sql = file => new URL('../' + file + '.sql', import.meta.url);
const read = file => readFileSync(sql('migrations/' + file), 'utf8').replace(/\r/g, '');
const md5 = body => createHash('md5').update(body).digest('hex');
const repeat = read('20261208150000_flowme_tu_repeat_stop_v1');
assert.equal(md5(repeat), 'd57ddfc9f9c350393448fc374f890f9a', 'expected 20261208150000@e785fa25');
const event = read('20261210100000_flowme_tu_event_row_v1');
const ruleA = '20261213010000_flowme_tu_repeat_stop_rule_a_fix_v1';
const trash = '20261213020000_flowme_tu_trash_31d_v1';

function once(text, from, to) {
  assert.equal(text.split(from).length, 2, from);
  return text.replace(from, () => to);
}

function definition(source, sig) {
  const name = sig.split('(')[0];
  const pattern = new RegExp('create (?:or replace )?function flowme_private\\.' + name
    + '\\([^)]*\\)\\s*returns[^\\n]+\\nas (\\$[a-z_]+\\$)([\\s\\S]*?)\\1;', 'g');
  const matches = [...source.matchAll(pattern)];
  assert.equal(matches.length, 1, sig);
  const [statement, , body] = matches[0];
  return { sig, body, ddl: statement.replace(/^create function /, 'create or replace function ') };
}

function edit(fn, body) {
  return { ...fn, body, ddl: once(fn.ddl, fn.body, body) };
}

// Undo only the six receipt predicates for the rollback. Check the intermediate
// bodies against 20261208150000@296cad6b before replaying the later edits.
function beforeP2(fn, count, expected) {
  let n = 0;
  const lines = fn.body.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].includes('from flowme_private.tu_ops_v1 rc where rc.owner_id=actor and rc.seq>')) continue;
    const predicate = lines[i + 2].match(/and \(rc\.device_id is distinct from (.+?) or (.+?) is not null /);
    assert.ok(predicate && lines[i + 1].includes('and rc.result in'), fn.sig);
    const [, device, batch] = predicate;
    // Seven lines from the P2 unseen() emitter replace two in r6. Leave the
    // surrounding condition and closing parentheses belonging to the caller intact.
    const tail = ' or b.batch_id=' + batch + ')))))))';
    const end = lines[i + 6].indexOf(tail);
    assert.ok(end >= 0, fn.sig);
    lines.splice(i, 7, lines[i] + ' and rc.device_id is distinct from ' + device,
      lines[i + 1] + '))' + lines[i + 6].slice(end + tail.length));
    n++;
  }
  const body = lines.join('\n');
  assert.equal(n, count, fn.sig);
  assert.equal(md5(body), expected, fn.sig);
  return edit(fn, body);
}

function eventRow(fn) {
  const piece = event.match(/'tu_apply_internal_v1\(text,text,boolean\)',\s+\$anchor\$([^\n]+?)\$anchor\$,\s+'before',\s+\$add\$([\s\S]*?)\$add\$/);
  assert.ok(piece);
  const [, anchor, addition] = piece;
  return edit(fn, once(fn.body, anchor, '/* FLOWME-EVENT-ROW-BEGIN */\n' + addition + '/* FLOWME-EVENT-ROW-END */\n' + anchor));
}

// runbooks/mvp-first-db-delta/link-update/apply.sql (file MD5 cfcdc06daa231b8b060e0a8c780afae8).
// Embed its two edits so a clean checkout needs neither the operator's directory nor Git history.
function linkUpdate(fn) {
  const body = once(fn.body, "'link.create','import.create'", "'link.create','link.update','import.create'");
  const fixed = "   where v.ext->>'visibility'='unlisted' and r.current_version_id is distinct from h.current_version_id";
  return edit(fn, once(body, fixed + ')', fixed + `
     -- 첫 판 2 (mvp-first-db-delta/link-update): a link.update may move a live link (not an ask link) to a new published,
     -- unlisted 판 of the same Flow, sent in this plan, whose steps have the same ids in the same order.
     and not (c->>'kind'='link.update' and not h.archived and r.archived is not true and v.ext->'ask' is null and exists(
       select 1 from jsonb_populate_recordset(null::flowme_private.tu_flow_versions_v1,data_rows->'versions') n
       where n.id=r.current_version_id and n.flow_id=h.id and n.status='published' and n.published_at is not null
         and n.ext->>'visibility'='unlisted' and n.ext->'ask' is null and jsonb_typeof(n.steps)='array' and jsonb_typeof(v.steps)='array'
         and not exists(select 1 from jsonb_array_elements(n.steps) q(e) where jsonb_typeof(e->'id') is distinct from 'string')
         and (select coalesce(jsonb_agg(e->'id' order by o),'[]'::jsonb) from jsonb_array_elements(n.steps) with ordinality q(e,o))
           =(select coalesce(jsonb_agg(e->'id' order by o),'[]'::jsonb) from jsonb_array_elements(v.steps) with ordinality q(e,o)))))`));
}

const prior = [
  ['tu_apply_internal_v1(text,text,boolean)', 4, 'fe00f0f1a61ec75f111b7f68f7830915', eventRow, '6d4705165b9353664ad5d81115561b4a'],
  ['tu_flow_publish_v1(text,text)', 1, '1056e27d4b643bbff96265a980f7869a', linkUpdate, '3d1c20b519237231a059fcef14227473'],
  ['tu_flow_publish_v2(text,text)', 1, '56ff67a4e2954fd32dc3fe3fceda222b', linkUpdate, '11b4f566ce601e1eb88860ee53f4a978'],
];
const old = prior.map(([sig, count, base, patch, expected]) => {
  const fn = patch(beforeP2(definition(repeat, sig), count, base));
  assert.equal(md5(fn.body), expected, sig);
  return fn;
});
const corrected = prior.map(([sig, , , patch]) => patch(definition(repeat, sig)));
const stage3 = definition(read('20261118135916_flowme_tu_stage3'), 'tu_purge_stage3(bigint)');
const operation = definition(read('20261207130000_flowme_tu_anchor_series_v1'), 'tu_operation_internal_v2(jsonb,jsonb)');
assert.equal(md5(stage3.body), '7f3900e3ab750df2bd73a2df175ffbef');
assert.equal(md5(operation.body), 'b4a3b6efce159b007ae2c66178e773f4');

function extend(fn, count) {
  const cutoff = "interval '30 days'";
  assert.equal(fn.body.split(cutoff).length - 1, count, fn.sig);
  return edit(fn, fn.body.replaceAll(cutoff, "interval '744 hours'").replaceAll('30 days', '744 hours'));
}

function protectChildren(fn) {
  // ON DELETE CASCADE must not take a newer, separately deleted task along with its parent.
  // Keep the live-child rescue through deleted ancestors. Detach only the root of a younger family.
  let body = once(fn.body, 'for kept in with recursive doomed(id) as (', 'for kept in with recursive expired(id) as (');
  body = once(body, "d.deleted_at<pg_catalog.now()-interval '744 hours'\n",
    "d.deleted_at<pg_catalog.now()-interval '744 hours'),\n                doomed(id) as (\n                  select id from expired\n");
  body = once(body, 'where t.owner_id=actor and t.deleted_at is null\n                order by t.id',
    `where t.owner_id=actor and (t.deleted_at is null
                  -- #33: detach a younger trash family before its expired parent cascades.
                  or (doomed.id in (select id from expired) and t.id not in (select id from expired)))
                order by t.id`);
  return edit(fn, body);
}

function values(fns) {
  return fns.map(fn => "    ('flowme_private." + fn.sig + "','" + md5(fn.body) + "')").join(',\n');
}
function guard(fns, label) {
  return `do $check$
declare r record; got text;
begin
  for r in select * from (values
${values(fns)}
  ) as expected(sig, hash) loop
    select md5(replace(p.prosrc,E'\\r','')) into got from pg_proc p where p.oid=to_regprocedure(r.sig);
    if got is distinct from r.hash then
      raise exception '${label} % expected % got %',r.sig,r.hash,got;
    end if;
  end loop;
end;
$check$;`;
}
function emit(path, text) {
  assert.ok(!text.includes('\r'));
  if (process.argv.includes('--check')) assert.equal(readFileSync(sql(path), 'utf8'), text, path);
  else writeFileSync(sql(path), text);
}

function bundle(name, description, before, after, unchanged = []) {
  const header = `-- Generated by supabase/generators/20261213010000_rule_a_and_trash.mjs (LF).
-- ${description}
-- MD5 of prosrc without CR. Stop on any missing or unexpected body. No data or grants changed.`;
  function migration(from, to, direction) {
    return `${header}
-- ${direction} ${name}
begin;
set local lock_timeout='2s';
set local search_path=pg_catalog;

${guard([...from, ...unchanged], 'HOLD')}

${to.map(fn => fn.ddl).join('\n\n')}

${guard([...to, ...unchanged], 'AFTER_MISMATCH')}
commit;
`;
  }
  emit('migrations/' + name, migration(before, after, 'Apply'));
  emit('rollback/' + name, migration(after, before, 'Rollback'));
  emit('operator/' + name + '_verify', `${header}
-- Verify immediately after ${name}. Every row must say OK.
begin read only;
set local search_path=pg_catalog;
with expected(sig, hash) as (values
${values([...after, ...unchanged])}
)
select e.sig, e.hash as expected_md5, md5(replace(p.prosrc,E'\\r','')) as actual_md5,
       case when md5(replace(p.prosrc,E'\\r',''))=e.hash then 'OK' else 'HOLD' end as status
from expected e left join pg_proc p on p.oid=to_regprocedure(e.sig)
order by e.sig;
commit;
`);
  for (const [i, fn] of before.entries()) console.log(name, fn.sig, md5(fn.body), '->', md5(after[i].body));
}

bundle(ruleA, '#23: apply e785fa25 rule A over event-row and link-update. Verify before #33. Roll back #33 first.',
  old, corrected);
bundle(trash, '#33: only purge after 744 hours. Requires #23. The two publish functions are checked only.',
  [corrected[0], stage3, operation], [protectChildren(extend(corrected[0], 3)), extend(stage3, 1), extend(operation, 1)],
  corrected.slice(1));
