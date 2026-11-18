import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const read = (path: string) => readFileSync(resolve(path), 'utf8').replace(/\r\n/g, '\n');
const filename = '20261119090000_flowme_tu_core_v1.sql';
const migration = read('supabase/migrations/' + filename);
const rollback = read('supabase/rollback/' + filename);
const tasks = read('docs/specs/2026-11-18-writing-task-unit/tasks.md');
const tables = ['accounts', 'folders', 'tasks', 'day_records', 'ops', 'conflicts'].map(
  name => 'flowme_private.tu_' + name + '_v1',
);
const api = ['open', 'pull', 'lookup', 'apply'];
const granted = api.flatMap(name => ['flowme_private.tu_', 'public.flowme_tu_'].map(prefix => prefix + name + '_v1'));
const marker = '-- (부록 B의 함수가 여기에 이어진다)';
const clean = (sql: string) => sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, '');
const compact = (sql: string) => sql.replace(/\s+/g, ' ').trim();
const code = clean(migration);
const lex = (sql: string) => clean(sql).replace(/'(?:''|[^'])*'/g, "''");
const bodyPattern = /\bas\s+(\$[a-z_]*\$)([\s\S]*?)\1\s*;/gi;

function appendix(letter: string) {
  const section = tasks.split('## 부록 ' + letter + '.')[1];
  assert.ok(section, 'Missing appendix ' + letter);
  const block = section.match(/^```sql\n([\s\S]*?)^```/m);
  assert.ok(block, 'Missing SQL block in appendix ' + letter);
  return block[1].trimEnd();
}

type Definition = { name: string; header: string; raw: string; body: string; index: number };
function definitions(sql: string): Definition[] {
  return [...sql.matchAll(/create function ([a-z_.0-9]+)\s*\(([^]*?)\)\s*(returns\b[^]*?)\bas\s+(\$[a-z_]*\$)([^]*?)\4\s*;/gi)]
    .map(match => ({ name: match[1], header: compact(match[0].slice(0, match[0].indexOf(match[4]))),
      raw: match[0], body: match[5], index: match.index! }));
}
const funcs = definitions(code);

test('S-01 — approved schema, limits, indexes and column definitions match appendix A', () => {
  const [schema, trailer] = appendix('A').split(marker);
  assert.ok(migration.startsWith('-- 승인 범위: 1단계 (2026-11-18). NOT APPLIED. 적용은 총괄만.\n'));
  assert.equal(compact(migration.split(marker)[0]), compact(schema));
  assert.ok(compact(migration).endsWith(compact(trailer)));
  assert.deepEqual([...code.matchAll(/\bcreate\s+table\s+([\w.]+)/gi)].map(m => m[1]), tables);
});

test('S-02 — only the declared TU objects and explicit authentication/signing dependencies occur', () => {
  const objectNames = new Set([...tables, ...funcs.map(f => f.name),
    'flowme_private.live_session_v1', 'flowme_private.alpha_command_signing_keys_v1',
    'auth.uid', 'extensions.hmac']);
  const aliases = new Set('a account c conflict_row e excluded f g o p r s stored t task tu_lookup_v1'.split(' '));
  for (const [, qualifier, name] of lex(migration).matchAll(/\b([a-z_]\w*)\.([a-z_]\w*|"C"|\*)/gi)) {
    assert.ok(qualifier === 'pg_catalog' || aliases.has(qualifier) || objectNames.has(qualifier + '.' + name),
      'Unexpected qualified name ' + qualifier + '.' + name);
  }
  const sqlCalls = new Set(['and','as','by','coalesce','conflict','exists','extract','from','greatest','if','in',
    'least','materialized','null','offset','or','set','then','values','where',
    'ancestors','chain','e','entries','items','keys','r']);
  for (const fn of funcs) {
    for (const [, name] of lex(fn.body).matchAll(/(?<![\w.])([a-z_]\w*)\s*\(/gi)) {
      assert.ok(sqlCalls.has(name.toLowerCase()), fn.name + ': unqualified call ' + name);
    }
    assert.doesNotMatch(lex(fn.body), /\b(?:execute|call|copy|dblink|listen|notify|set_config)\b/i);
    const localSources = new Set(['account','ancestors','chain','page']);
    for (const [, source] of lex(fn.body).matchAll(/\b(?:from|join)\s+([a-z_][\w.]*)/gi)) {
      // EXTRACT(unit FROM expression) and IS [NOT] DISTINCT FROM are expressions.
      assert.ok(objectNames.has(source) || source.startsWith('pg_catalog.') || localSources.has(source)
        || ['day_value','task.do_date','mark','target_date','actor'].includes(source)
        || source === 'current_value', fn.name + ': unrecognized source ' + source);
    }
  }
});

test('S-03 — every mutation targets an approved TU table and the signing key is read once', () => {
  const sql = lex(migration);
  assert.doesNotMatch(sql, /\b(?:drop|truncate|delete\s+from|create\s+(?:trigger|schema)|alter\s+(?!table\b))\b/i);
  for (const [, target] of sql.matchAll(/\b(?:alter\s+table|insert\s+into|update(?!\s*;|\s+set\b))\s+([\w.]+)/gi)) {
    assert.ok(tables.includes(target), 'Unexpected write to ' + target);
  }
  assert.equal([...sql.matchAll(/flowme_private\.alpha_command_signing_keys_v1/g)].length, 1);
  assert.match(sql, /\bselect\s+secret_key\s+into\s+signing_key\s+from\s+flowme_private\.alpha_command_signing_keys_v1\s+where\s+id\s*;/i);
  assert.doesNotMatch(lex(rollback), /\b(?:truncate|insert|update|delete\s+from|alter)\b/i);
});

test('S-04 — fixed RPC headers, private invoker helpers and sealed search paths', () => {
  const fixed = definitions(clean(appendix('B')));
  assert.equal(fixed.length, 8);
  assert.equal(funcs.length, [...code.matchAll(/\bcreate\s+function\b/gi)].length);
  for (const fn of funcs) {
    const reference = fixed.find(f => fn.name === f.name);
    if (reference) {
      assert.equal(fn.header, reference.header);
      if (fn.name.startsWith('public.')) assert.equal(compact(fn.body), compact(reference.body));
    } else {
      assert.match(fn.name, /^flowme_private\.tu_[a-z_]+_internal_v1$/);
      assert.match(fn.header, /\bsecurity invoker set search_path = '' as$/);
    }
  }
  assert.deepEqual(funcs.filter(f => granted.includes(f.name)).map(f => f.name).sort(), [...granted].sort());
});

test('S-05 — only the eight RPCs grant EXECUTE, and every helper revokes all API roles', () => {
  const fixed = clean(appendix('B'));
  const grants = (sql: string) => [...sql.matchAll(/\bgrant\b[^;]*;/gi)].map(m => compact(m[0])).sort();
  assert.deepEqual(grants(code), grants(fixed));
  const fixedRevokes = (sql: string) => [...sql.matchAll(/\brevoke all on function ([\w.]+)\([^;]*?;/gi)]
    .filter(m => granted.includes(m[1])).map(m => compact(m[0])).sort();
  assert.deepEqual(fixedRevokes(code), fixedRevokes(fixed));

  const revocations = [...code.matchAll(/\brevoke all on function ([\w.]+)\([^;]*?\) from public, anon, authenticated, service_role;/gi)]
    .map(m => m[1]).sort();
  assert.deepEqual(revocations, funcs.map(f => f.name).sort());
  for (const fn of funcs.filter(f => !granted.includes(f.name))) {
    assert.ok(code.slice(fn.index + fn.raw.length).trimStart().startsWith('revoke all on function ' + fn.name + '('));
  }
  assert.doesNotMatch(code, /grant\s+[^;]*?\bon\s+table\b/i);
});

test('S-06 — all six tables enable and force RLS without policies', () => {
  for (const verb of ['enable','force']) {
    const rowSecurity = new RegExp('alter table ([\\w.]+)\\s+' + verb + ' row level security;', 'gi');
    assert.deepEqual([...code.matchAll(rowSecurity)].map(m => m[1]), tables);
  }
  assert.doesNotMatch(code, /\bcreate\s+policy\b/i);
});

test('S-07 — each file is one transaction and rollback drops precisely the declared objects', () => {
  for (const file of [migration, rollback]) {
    const sql = lex(file).trim();
    assert.match(sql, /^begin\s*;/i);
    assert.match(sql, /commit\s*;$/i);
    assert.doesNotMatch(sql.slice(0, sql.lastIndexOf('commit')), /\b(?:commit|rollback)\b/i);
  }
  const startRollback = '-- 올리는 파일에서 만든 안쪽 함수(tu_*_internal_v1)를 여기에 하나씩 적는다.';
  const [before, after] = appendix('D').split(startRollback);
  assert.equal(compact(clean(rollback.split(startRollback)[0])), compact(clean(before)));
  assert.match(rollback.split('begin;')[0], /모든 등록 계정에서 새 쓰기 화면에 작성한 글이 영구 삭제/);
  assert.ok(compact(rollback).endsWith(compact(after)));
  assert.doesNotMatch(clean(rollback), /\bcascade\b/i);
  const drops = [...clean(rollback).matchAll(/drop function ([\w.]+)\(/g)].map(m => m[1]);
  assert.deepEqual(drops.sort(), funcs.map(f => f.name).sort());
  const dropSignatures = [...clean(rollback).matchAll(/drop function ([\w.]+\([^;]*?\));/g)].map(m => compact(m[1])).sort();
  const revokedSignatures = [...code.matchAll(/revoke all on function ([\w.]+\([^;]*?\)) from /g)].map(m => compact(m[1])).sort();
  assert.deepEqual(dropSignatures, revokedSignatures);

  const statements = clean(rollback).split(';').map(s => compact(s)).filter(Boolean);
  assert.ok(statements.every(s => /^(?:begin$|commit$|notify pgrst, 'reload schema'$|drop (?:table|function) )/.test(s)));
  assert.equal(statements.length, funcs.length + tables.length + 3);
  const outer = clean(migration).replace(bodyPattern, 'as BODY;');
  assert.equal([...outer.matchAll(/\bbegin\s*;/g)].length, 1);
});

test('Regression — distinct operation IDs, move revival receipts and timestamp updates for new rejections', () => {
  const apply = compact(funcs.find(f => f.name === 'flowme_private.tu_apply_v1')!.body);
  assert.match(apply, /op_ids := pg_catalog\.array_append\(op_ids, op->>'opId'\); end loop; end loop; if op_count <> \(select pg_catalog\.count\(distinct id collate pg_catalog\."C"\) from pg_catalog\.unnest\(op_ids\) id\) then return '\{"ok":false,"reason":"invalid"\}'/);
  assert.match(apply, /on conflict \(owner_id,op_id\) do nothing; if found then logged_rejection := true/);
  assert.match(apply, /set seq = current_seq, updated_at = pg_catalog\.now\(\) where a\.owner_id = actor and \(a\.seq <> current_seq or logged_rejection\)/);
  const edit = compact(funcs.find(f => f.name === 'flowme_private.tu_edit_internal_v1')!.body);
  assert.match(edit, /if is_move and was_revived then return pg_catalog\.jsonb_build_object\('result', 'revived', 'effect', pg_catalog\.jsonb_build_object\( 'prev', current_value \|\| pg_catalog\.jsonb_build_object\('sort_key', task\.sort_key, 'first_date', task\.first_date\), 'postponed', false, 'record_prev', null\)\)/);
});

test('S-08 — RPCs derive ownership from auth.uid() and every row source or write carries the actor', () => {
  for (const fn of funcs) {
    assert.doesNotMatch(fn.header, /\b(?:actor|owner(?:_id)?)\s+uuid\b/i);
    if (granted.includes(fn.name) && fn.name.startsWith('flowme_private.')) {
      assert.match(fn.body, /\bactor uuid := auth\.uid\(\)/);
      assert.match(fn.body, /\bactor is null or flowme_private\.live_session_v1\(\) is not true/);
      const kind = fn.name.match(/tu_(\w+)_v1$/)![1];
      assert.ok(compact(fn.body).includes(
        "exception when others then raise log 'flowme tu_" + kind + " SQLSTATE %', sqlstate; return '{\"ok\":false,\"reason\":\"unavailable\"}'",
      ));
    }
    const refs = [...lex(fn.body).matchAll(/\b(?:from|join|update|into)\s+(flowme_private\.tu_\w+_v1)\s+(?:as\s+)?([a-z_]\w*)?/gi)];
    if (refs.length) assert.match(fn.body, /\bactor uuid := auth\.uid\(\)/);
    for (const [i, ref] of refs.entries()) {
      const rest = lex(fn.body).slice(ref.index, refs[i + 1]?.index).split(';')[0];
      if (ref[0].toLowerCase().startsWith('into ')) {
        assert.match(rest, /\(\s*owner_id\s*,[^)]*\)\s*values\s*\(\s*actor\s*,/i);
      } else {
        assert.ok(ref[2], 'Expected explicit relation alias for ' + ref[1]);
        assert.match(rest, new RegExp('\\b' + ref[2] + '\\.owner_id\\s*=\\s*actor\\b', 'i'), fn.name + ': ' + rest);
      }
    }
  }
  const open = funcs.find(f => f.name === 'flowme_private.tu_open_v1')!;
  assert.doesNotMatch(open.body, /\b(?:insert|update|delete|merge)\b/i);
});

test('Fix 1 — unexpected errors log only a constant label and SQLSTATE', () => {
  const logs = [...code.matchAll(/raise log[^;]*;/g)].map(m => m[0]);
  assert.deepEqual(logs, [...api.slice(0, 3), 'apply command', 'apply'].map(
    kind => "raise log 'flowme tu_" + kind + " SQLSTATE %', sqlstate;",
  ));
  assert.match(compact(code), /if sqlstate <> 'TU001' then raise log 'flowme tu_apply command SQLSTATE %', sqlstate; end if;/);
});

test('Fix 1 — ordinary SQL enrolls and removes only the same explicitly selected TU account', () => {
  const enable = clean(read('scripts/alpha/tu-enable-account-mcp.sql'));
  const disable = clean(read('scripts/alpha/tu-disable-account-mcp.sql'));
  for (const sql of [enable, disable]) {
    assert.doesNotMatch(sql, /^\s*\\/m);
    assert.match(compact(sql), /^begin; set local search_path = ''; .+ commit;$/);
    assert.equal([...sql.matchAll(/\bcommit;/gi)].length, 1);
    assert.doesNotMatch(sql, /\b(?:alter|truncate|cascade|drop|update)\s+(?!;)/i);
  }
  assert.match(compact(enable), /insert into flowme_private\.tu_accounts_v1 \(owner_id, state, epoch, migration_id, settings\) values \('PASTE_OWNER_UUID'::uuid, 'moved', pg_catalog\.pg_current_xact_id\(\)::text::integer, null, '\{"tu_step1_enrollment":"manual-20261118"\}'::jsonb\) returning epoch as tu_registered_epoch/);
  assert.match(disable, /confirmation !~ '\^DELETE-TU-DATA:\[1-9\]\[0-9\]\{0,9\}\$'/);
  const original = clean(read('scripts/alpha/tu-disable-account.sql'));
  const lockedDelete = (sql: string) => compact(sql.slice(sql.indexOf('perform 1 from flowme_private.tu_accounts_v1'), sql.indexOf('$disable$;')));
  assert.equal(lockedDelete(disable), lockedDelete(original));
  const deletes = [...disable.matchAll(/delete from (\S+) where owner_id = target_owner/g)].map(m => m[1]);
  assert.deepEqual(deletes.sort(), [...tables].sort());
});
