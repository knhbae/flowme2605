// 날짜 미정 일정 보관 묶음 A (20261207130000): static checks of the generated SQL against the app's model (no database here).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { allBackupColumns } from './backup-format';

const root = path.resolve(__dirname, '../../../..');
const NAME = '20261207130000_flowme_tu_anchor_series_v1';
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const md5 = (s: string) => createHash('md5').update(s.replace(/\r/g, ''), 'utf8').digest('hex');
const fnRe = /create\s+(?:or\s+replace\s+)?function\s+(flowme_private|public)\.([a-z0-9_]+)\s*\(([^)]*)\)\s*returns[\s\S]*?\bas\s+(\$[a-z_]*\$)([\s\S]*?)\4\s*;/gi;
const functions = (sql: string) => new Map([...sql.matchAll(fnRe)].map(m => [m[1] + '.' + m[2], m[5]]));

const migration = read(`supabase/migrations/${NAME}.sql`);
const rollback = read(`supabase/rollback/${NAME}.sql`);
const verify = read(`supabase/operator/${NAME}_verify.sql`);
const made = functions(migration);

test('묶음 A: every v1 function stays as it is; the v2 copies match the v1 bodies the guard pins', () => {
  const latest = new Map<string, string>();
  const dir = path.join(root, 'supabase/migrations');
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.sql') && f < NAME).sort())
    for (const [k, v] of functions(read('supabase/migrations/' + f))) latest.set(k, v);
  for (const name of ['tu_apply_v1', 'tu_pull_v1', 'tu_page_internal_v1', 'tu_backup_document_v1', 'tu_backup_v1', 'tu_flow_publish_v1']) {
    assert.ok(!made.has('flowme_private.' + name), name + ' is not redefined');
    const base = md5(latest.get('flowme_private.' + name)!);
    assert.ok(migration.includes(`'${base}',null::text)`), name + ' base md5 pinned in the guard');
  }
  // The only existing function changed in place: tu_account_clear_v1, both allowlists, on the base or the alarm body.
  assert.ok(!made.has('flowme_private.tu_account_clear_v1'));
  assert.match(migration, /old_text constant text:=\$q\$'tu_time_blocks_v1'\$q\$;/);
  assert.match(migration, /new_text constant text:=\$q\$'tu_time_blocks_v1','tu_anchor_series_v1'\$q\$;/);
  assert.match(migration, /2d59b4fad4cf3330c85e4b3e1646c485','dc133fcfb20ccf9932efb49178136188'/);
  // Each new function's md5 in the verify file follows its body.
  for (const [name, body] of made) {
    if (name.startsWith('public.')) continue;
    assert.ok(verify.includes(`'${md5(body)}')`), name + ' md5 in verify');
  }
  assert.deepEqual([...made.keys()].sort(), ['flowme_private.tu_anchor_series_op_v1', 'flowme_private.tu_apply_v2', 'flowme_private.tu_backup_document_v2',
    'flowme_private.tu_backup_v2', 'flowme_private.tu_flow_publish_v2', 'flowme_private.tu_operation_internal_v2', 'flowme_private.tu_page_internal_v2',
    'flowme_private.tu_pull_v2', 'public.flowme_tu_apply_v2', 'public.flowme_tu_backup_v2', 'public.flowme_tu_flow_publish_v2', 'public.flowme_tu_pull_v2']);
});

test('묶음 A: the table, the wire row and the backup columns are one shape', () => {
  const table = migration.slice(migration.indexOf('create table if not exists flowme_private.tu_anchor_series_v1'));
  const body = table.slice(0, table.indexOf('\n);'));
  const columns = [...body.matchAll(/^\s+([a-z_]+) (?:uuid|text|integer|bigint|jsonb|timestamptz)\b/gm)].map(m => m[1])
    .concat([...body.matchAll(/,\s+([a-z_]+) (?:bigint|text|timestamptz)\b/g)].map(m => m[1]));
  const want = allBackupColumns.tu_anchor_series_v1.split(' ');
  assert.deepEqual([...new Set(columns)].filter(c => c !== 'owner_id').sort(), [...want].sort());
  // series.put row keys = model/wire.ts seriesFields.
  assert.match(made.get('flowme_private.tu_anchor_series_op_v1')!, /array\['folder_id','anchor_task_id','anchor_title','start_unit','start_offset',\s*'end_count','until_offset','projection_id','origin','ext','definition'\]/);
});

test('묶음 A: apply refuses an 이정표 date save without its series (규칙 10), series ops are all-or-nothing, rollback keeps rows', () => {
  const apply = made.get('flowme_private.tu_apply_v2')!;
  assert.match(apply, /\^\(repeat\|occ\|memo\|settings\|stage3\|trash\|series\)\\\./);
  assert.match(apply, /series_unknown:=exists\(/);
  assert.match(apply, /if series_unknown then raise exception using errcode='TU001',message='exists'; end if;\n    exception when others then/);
  assert.match(apply, /tu_operation_internal_v2\(op,/);
  assert.match(apply, /tu_page_internal_v2\(/);
  assert.match(made.get('flowme_private.tu_flow_publish_v2')!, /undo_batch:='flow-undo-'\|\|import_key;/);
  assert.match(rollback, /if exists\(select 1 from flowme_private\.tu_anchor_series_v1\) then/);
  assert.doesNotMatch(rollback, /create (or replace )?function|tu_(apply|pull|page_internal|backup|backup_document|flow_publish|account_clear)_v1\(/);
});
