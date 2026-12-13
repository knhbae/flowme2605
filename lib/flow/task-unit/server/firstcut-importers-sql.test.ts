import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const draft = (file: string) => readFileSync(
  new URL('../../../../supabase/migrations/drafts/firstcut-importers/' + file, import.meta.url), 'utf8'
).replaceAll('\r', '');
const apply = draft('apply.sql'), verify = draft('verify.sql');
const [declaration, body, after] = apply.split('$count$');

test('importers draft gates before billing and aggregates only within its own per-Flow limit', () => {
  assert.match(declaration, /create or replace function public\.flowme_tu_flow_importers_v1\(flow_id text\) returns integer\s+language plpgsql volatile security definer set search_path=''/);
  assert.equal((apply.match(/create or replace function/g) ?? []).length, 1);
  assert.doesNotMatch(apply, /^\s*(grant|revoke|create table|alter|drop)\b/im);
  assert.deepEqual(body.trim().split('\n').map(line => line.trim()), [
    'begin',
    'if flowme_private.tu_firstcut_flow_v1(flow_id) is not true then return null; end if;',
    "if flowme_private.tu_flow_hit_v1('imp:' || flow_id, 60, interval '1 minute') is not true then return null; end if;",
    "return (flowme_private.tu_flow_notes_public_v1(flow_id) #>> '{people,count}')::integer;",
    'end;',
  ]);
});

test('importers verification is read-only and pins the stage-3 count and the proposed body separately', () => {
  const digest = createHash('md5').update(body).digest('hex');
  assert.ok(after.includes(digest));
  assert.ok(verify.includes(digest));
  assert.match(verify, /begin read only;[\s\S]+READY_TO_APPLY[\s\S]+APPLIED[\s\S]+rollback;\s*$/);
  assert.doesNotMatch(verify, /^\s*(create|alter|drop|insert|update|delete|grant|revoke|notify)\b/im);
  for (const sql of [apply, verify]) {
    assert.match(sql, /^-- DRAFT/);
    assert.ok(sql.includes('9a78652bd79de2ba3bdddac9ebcee2eb'));
    for (const role of ['anon', 'authenticated', 'service_role']) assert.ok(sql.includes("has_function_privilege('" + role + "',rpc.oid,'execute')"));
  }
});
