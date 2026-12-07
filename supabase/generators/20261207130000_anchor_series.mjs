// Generates supabase/{migrations,rollback,operator} files for 20261207130000_flowme_tu_anchor_series_v1 (날짜 미정 일정 보관,
// FLOW-A2-SPEC 3-1 묶음 A) from the repository's latest definition of every function it copies. Run from the repo root:
//   node supabase/generators/20261207130000_anchor_series.mjs
// The v1 functions stay as they are (old apps keep calling them); the v2 copies are their bodies plus the series parts, and
// every md5 below follows the bodies. Nothing is applied.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const NAME = '20261207130000_flowme_tu_anchor_series_v1';
const root = process.cwd();
const migDir = path.join(root, 'supabase/migrations');
const md5 = s => crypto.createHash('md5').update(s.replace(/\r/g, ''), 'utf8').digest('hex');
const LF = s => s.replace(/\r\n/g, '\n');
const re = /create\s+(?:or\s+replace\s+)?function\s+(flowme_private|public)\.([a-z0-9_]+)\s*\(([^)]*)\)\s*returns[\s\S]*?\bas\s+(\$[a-z_]*\$)([\s\S]*?)\4\s*;/gi;

// Latest definition (header + body) of each function, from every migration before this one, in file order.
const latest = new Map();
for (const file of fs.readdirSync(migDir).filter(f => f.endsWith('.sql') && f < NAME).sort()) {
  const text = LF(fs.readFileSync(path.join(migDir, file), 'utf8'));
  for (const m of text.matchAll(re)) latest.set(m[1] + '.' + m[2], { file, full: m[0], tag: m[4], body: m[5] });
}
const def = name => { const d = latest.get(name); if (!d) throw Error('no definition of ' + name); return d; };
const replaceOnce = (s, a, b, label) => {
  const n = s.split(a).length - 1;
  if (n !== 1) throw Error(`${label}: expected one match, found ${n}`);
  return s.replace(a, () => b);
};
const B = String.fromCharCode(92);

// ---- The v1 bodies the v2 copies come from (BASE: unchanged by this migration, checked before apply).
const copied = {
  tu_apply_v1: 'tu_apply_v1(text,text)',
  tu_pull_v1: 'tu_pull_v1(bigint,integer)',
  tu_page_internal_v1: 'tu_page_internal_v1(bigint,bigint,integer,boolean)',
  tu_backup_document_v1: 'tu_backup_document_v1()',
  tu_backup_v1: 'tu_backup_v1()',
  tu_flow_publish_v1: 'tu_flow_publish_v1(text,text)',
};
const bases = Object.entries(copied).map(([name, signature]) => ({ name, signature, file: def('flowme_private.' + name).file, md5: md5(def('flowme_private.' + name).body) }));

// ---- v2 copies: header renamed, body edited.
const copy = (from, to, edit) => {
  const d = def('flowme_private.' + from);
  const body = edit(d.body);
  const head = d.full.slice(0, d.full.indexOf(d.tag));
  const newHead = replaceOnce(head.replace(/^create\s+(?:or\s+replace\s+)?function/i, 'create or replace function'),
    'flowme_private.' + from + '(', 'flowme_private.' + to + '(', to + ' header');
  return { name: to, from, file: d.file, body, sql: newHead + d.tag + body + d.tag + ';' };
};

const SERIES_SQL_ROW = `to_jsonb(x)-'owner_id'`;
const pageV2 = copy('tu_page_internal_v1', 'tu_page_internal_v2', body => replaceOnce(replaceOnce(replaceOnce(body,
  `    union all select x.seq from flowme_private.tu_time_blocks_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=hi
`, `    union all select x.seq from flowme_private.tu_time_blocks_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=hi
    union all select x.seq from flowme_private.tu_anchor_series_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=hi
`, 'page cutoff'),
  `from flowme_private.tu_time_blocks_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
`, `from flowme_private.tu_time_blocks_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
      'anchorSeries',coalesce((select jsonb_agg(${SERIES_SQL_ROW} order by x.seq,x.id collate pg_catalog."C") from flowme_private.tu_anchor_series_v1 x where x.owner_id=actor and x.seq>cursor_seq and x.seq<=next_seq),'[]'::jsonb),
`, 'page rows'),
  `member.name in ('repeats','occurrences','dayMemos','preferences','recordNotes','timeBlocks')`,
  `member.name in ('repeats','occurrences','dayMemos','preferences','recordNotes','timeBlocks','anchorSeries')`, 'page quiet'));

const pullV2 = copy('tu_pull_v1', 'tu_pull_v2', body => replaceOnce(body,
  'flowme_private.tu_page_internal_v1(cursor_seq, a.hi, max_rows, false)', 'flowme_private.tu_page_internal_v2(cursor_seq, a.hi, max_rows, false)', 'pull page'));

const RULE10_BEFORE = `      -- 20261207130000 (날짜 미정 일정 보관, FLOW-A2-SPEC 2-1 규칙 10): a command that changes an 이정표's date carries a
      -- series op for every live series counted from it. One that does not (an old screen, or a device that has not read
      -- them yet) is refused whole after its ops are tried, so no series keeps rounds placed from another date. Read before
      -- the ops run; ops already stored answer as stored. Mirrors seriesUnknown in lib/flow/task-unit/server/memory-backend.ts.
      series_unknown:=exists(select 1 from pg_catalog.jsonb_array_elements(command->'ops') q
        join flowme_private.tu_tasks_v1 t on t.owner_id=actor and t.id=q->>'id'
        join flowme_private.tu_anchor_series_v1 s on s.owner_id=actor and s.anchor_task_id=t.id and s.deleted_at is null
        where q->>'kind'='task.move'
          and not exists(select 1 from flowme_private.tu_ops_v1 o where o.owner_id=actor and o.op_id=q->>'opId')
          and (t.do_unit is distinct from q#>>'{to,do_unit}' or pg_catalog.to_char(t.do_date,'YYYY-MM-DD') is distinct from q#>>'{to,do_date}')
          and not exists(select 1 from pg_catalog.jsonb_array_elements(command->'ops') x where x->>'kind' like 'series.%' and x->>'id'=s.id));
`;
const applyV2 = copy('tu_apply_v1', 'tu_apply_v2', body => {
  let b = replaceOnce(body, '  phase3_compound boolean;\n', '  phase3_compound boolean;\n  series_unknown boolean;\n', 'apply declare');
  b = replaceOnce(b, `q->>'kind' ~ '^(repeat|occ|memo|settings|stage3|trash)${B}.'`, `q->>'kind' ~ '^(repeat|occ|memo|settings|stage3|trash|series)${B}.'`, 'apply compound');
  b = replaceOnce(b, `    begin
      for op in select item from pg_catalog.jsonb_array_elements(command->'ops') as entries(item) loop
        select o.* into stored`, `    begin
${RULE10_BEFORE}      for op in select item from pg_catalog.jsonb_array_elements(command->'ops') as entries(item) loop
        select o.* into stored`, 'apply rule 10 read');
  b = replaceOnce(b, `      end loop;
    exception when others then`, `      end loop;
      if series_unknown then raise exception using errcode='TU001',message='exists'; end if;
    exception when others then`, 'apply rule 10 refuse');
  b = replaceOnce(b, 'outcome := flowme_private.tu_operation_internal_v1(op,', 'outcome := flowme_private.tu_operation_internal_v2(op,', 'apply operation');
  b = replaceOnce(b, 'page := flowme_private.tu_page_internal_v1(', 'page := flowme_private.tu_page_internal_v2(', 'apply page');
  return b;
});

const documentV2 = copy('tu_backup_document_v1', 'tu_backup_document_v2', body => replaceOnce(body,
  `from flowme_private.tu_time_blocks_v1 x where x.owner_id=actor having count(*)>0),'{}'::jsonb);
`, `from flowme_private.tu_time_blocks_v1 x where x.owner_id=actor having count(*)>0),'{}'::jsonb);
  table_rows:=table_rows || coalesce((select jsonb_build_object('tu_anchor_series_v1',jsonb_agg(${SERIES_SQL_ROW} order by x.seq,x.id collate pg_catalog."C")) from flowme_private.tu_anchor_series_v1 x where x.owner_id=actor having count(*)>0),'{}'::jsonb);
`, 'backup rows'));
const backupV2 = copy('tu_backup_v1', 'tu_backup_v2', body => replaceOnce(body,
  'flowme_private.tu_backup_document_v1()', 'flowme_private.tu_backup_document_v2()', 'backup document'));

const SERIES_COLS = 'id,folder_id,anchor_task_id,anchor_title,start_unit,start_offset,end_count,until_offset,definition,projection_id,origin,ext,seq,at_ms,device_id,created_at,updated_at,deleted_at,delete_batch';
const SERIES_SET = SERIES_COLS.split(',').filter(c => c !== 'id' && c !== 'created_at').map(c => `${c}=excluded.${c}`).join(',');
const publishV2 = copy('tu_flow_publish_v1', 'tu_flow_publish_v2', body => {
  let b = replaceOnce(body, ' key_flow text; key_ver text; next_seq bigint;\n', ' key_flow text; key_ver text; next_seq bigint; undo_batch text; import_key text;\n', 'publish declare');
  b = replaceOnce(b, ` update flowme_private.tu_accounts_v1 a set seq=next_seq,updated_at=statement_timestamp() where a.owner_id=actor;
`, ` -- 20261207130000 (날짜 미정 일정 보관): the series an import keeps (a v1.4 repeat counted from an 이정표, server/flow-import.ts).
 insert into flowme_private.tu_anchor_series_v1(owner_id,${SERIES_COLS})
  select actor,${SERIES_COLS.split(',').map(c => 'r.' + c).join(',')}
  from jsonb_populate_recordset(null::flowme_private.tu_anchor_series_v1,coalesce(data_rows->'anchorSeries','[]'::jsonb)) r
  on conflict(owner_id,id) do update set ${SERIES_SET};
 -- 가져오기 되돌리기 takes the import's series along (origin.import_id), with the repeat each one shows when that repeat is
 -- no item of the import (the plan above deletes those) and holds no record (a round's done, skip, memo, record note or
 -- time block); 다시 살리기 brings back what that undo took. Mirrors flowSeriesUndo in server/memory-backend.ts.
 import_key:=p#>>'{outcome,importId}';
 if c->>'kind' in ('import.undo','import.restore') and import_key is not null then
  undo_batch:='flow-undo-'||import_key;
  if c->>'kind'='import.undo' then
   update flowme_private.tu_repeats_v1 r set deleted_at=statement_timestamp(),delete_batch=undo_batch,seq=next_seq,updated_at=statement_timestamp()
    from flowme_private.tu_anchor_series_v1 s
    where s.owner_id=actor and s.deleted_at is null and s.origin->>'import_id'=import_key
      and r.owner_id=actor and r.id=s.projection_id and r.deleted_at is null
      and not exists(select 1 from flowme_private.tu_flow_imports_v1 i cross join lateral jsonb_array_elements(case when jsonb_typeof(i.items)='array' then i.items else '[]'::jsonb end) m(item)
        where i.owner_id=actor and i.id=import_key and m.item->>'id'=r.id)
      and not exists(select 1 from flowme_private.tu_occurrences_v1 o where o.owner_id=actor and o.repeat_id=r.id and o.deleted_at is null)
      and not exists(select 1 from flowme_private.tu_record_notes_v1 n where n.owner_id=actor and n.target_type='repeat' and n.target_id=r.id and n.deleted_at is null)
      and not exists(select 1 from flowme_private.tu_time_blocks_v1 k where k.owner_id=actor and k.target_type='repeat' and k.target_id=r.id and k.deleted_at is null);
   update flowme_private.tu_anchor_series_v1 s set deleted_at=statement_timestamp(),delete_batch=undo_batch,seq=next_seq,updated_at=statement_timestamp()
    where s.owner_id=actor and s.deleted_at is null and s.origin->>'import_id'=import_key;
  else
   update flowme_private.tu_repeats_v1 r set deleted_at=null,delete_batch=null,seq=next_seq,updated_at=statement_timestamp()
    from flowme_private.tu_anchor_series_v1 s
    where s.owner_id=actor and s.delete_batch=undo_batch and s.origin->>'import_id'=import_key
      and r.owner_id=actor and r.id=s.projection_id and r.delete_batch=undo_batch;
   update flowme_private.tu_anchor_series_v1 s set deleted_at=null,delete_batch=null,seq=next_seq,updated_at=statement_timestamp()
    where s.owner_id=actor and s.delete_batch=undo_batch and s.origin->>'import_id'=import_key;
  end if;
 end if;
 update flowme_private.tu_accounts_v1 a set seq=next_seq,updated_at=statement_timestamp() where a.owner_id=actor;
`, 'publish series');
  return b;
});

// ---- New: the series op and the operation dispatcher in front of tu_operation_internal_v1.
const intCheck = (x, lo, hi) => `(case when jsonb_typeof(${x})='number' and (${x})::text ~ '^-?[0-9]{1,7}$' then ((${x})::text)::integer between ${lo} and ${hi} else false end)`;
const idCheck = x => `(${x}='null'::jsonb or flowme_private.tu_text_internal_v1(${x},1,160) and (${x})#>>'{}' ~ '[^[:space:]]')`;
const OP_BODY = `
declare
  actor uuid:=auth.uid(); kind text:=op->>'kind'; sid text:=op->>'id'; r jsonb:=op->'row'; base_seq bigint;
  prior flowme_private.tu_anchor_series_v1%rowtype; had_prior boolean;
  n_folder text; n_anchor text; n_projection text; n_count integer; n_until jsonb; n_origin jsonb;
begin
  -- Shape first (the same checks as isTuOp in lib/flow/task-unit/model/wire.ts: series.put / series.delete /
  -- series.restore), then the decision of anchorSeriesDecision in model/anchor-series.ts.
  if kind='series.put' then
    if not flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at','base','row'])
       or not flowme_private.tu_uint_internal_v1(op->'base')
       or not flowme_private.tu_keys_internal_v1(r,array['folder_id','anchor_task_id','anchor_title','start_unit','start_offset',
         'end_count','until_offset','projection_id','origin','ext','definition'])
       or not ${idCheck(`r->'folder_id'`)} or not ${idCheck(`r->'anchor_task_id'`)} or not ${idCheck(`r->'projection_id'`)}
       or not flowme_private.tu_text_internal_v1(r->'anchor_title',1,2000) or r->>'anchor_title' ~ '[\\r\\n]'
       or jsonb_typeof(r->'start_unit') is distinct from 'string' or r->>'start_unit' not in ('day','week','month','monthday')
       or not ${intCheck(`r->'start_offset'`, -36500, 36500)}
       or not (r->'end_count'='null'::jsonb or flowme_private.tu_uint_internal_v1(r->'end_count') and (r->>'end_count')::numeric between 1 and 1000000)
       or not (r->'until_offset'='null'::jsonb or ${intCheck(`r->'until_offset'`, -36500, 36500)}
         or flowme_private.tu_keys_internal_v1(r->'until_offset',array['months','days'],array['first'])
           and ${intCheck(`r#>'{until_offset,months}'`, -1200, 1200)} and ${intCheck(`r#>'{until_offset,days}'`, -36500, 36500)}
           and (not (r->'until_offset') ? 'first' or r#>'{until_offset,first}'='true'::jsonb))
       or r->'end_count'<>'null'::jsonb and r->'until_offset'<>'null'::jsonb
       or jsonb_typeof(r->'ext') is distinct from 'object'
       or jsonb_typeof(r->'definition') is distinct from 'object' or (r->'definition') ?| array['start_date','ends','folder_id']
       or flowme_private.tu_repeat_valid_stage3((r->'definition')||jsonb_build_object('start_date','2000-01-01','ends',jsonb_build_object('kind','none'))) is not true then
      raise exception using errcode='TU001',message='shape';
    end if;
  elsif kind='series.delete' then
    if not flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at','base','deleteBatch'])
       or not flowme_private.tu_uint_internal_v1(op->'base') or not flowme_private.tu_text_internal_v1(op->'deleteBatch',1,160) then
      raise exception using errcode='TU001',message='shape';
    end if;
  elsif kind='series.restore' then
    if not flowme_private.tu_keys_internal_v1(op,array['opId','kind','id','at','deleteBatch'])
       or not flowme_private.tu_text_internal_v1(op->'deleteBatch',1,160) then
      raise exception using errcode='TU001',message='shape';
    end if;
  else
    raise exception using errcode='TU001',message='shape';
  end if;
  if sid !~ '^series-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception using errcode='TU001',message='id';
  end if;
  select * into prior from flowme_private.tu_anchor_series_v1 s where s.owner_id=actor and s.id=sid for update;
  had_prior:=found;
  if kind='series.restore' then
    if not had_prior then raise exception using errcode='TU001',message='missing'; end if;
    if prior.deleted_at is null or prior.delete_batch is distinct from op->>'deleteBatch' then return '{"result":"noop"}'::jsonb; end if;
    update flowme_private.tu_anchor_series_v1 s set deleted_at=null,delete_batch=null,seq=(mark->>'s')::bigint,at_ms=(mark->>'t')::bigint,
      device_id=mark->>'d',updated_at=now() where s.owner_id=actor and s.id=sid;
    return '{"result":"applied"}'::jsonb;
  end if;
  base_seq:=(op->>'base')::bigint;
  if kind='series.delete' then
    if not had_prior then raise exception using errcode='TU001',message='missing'; end if;
    if prior.deleted_at is not null then return '{"result":"noop"}'::jsonb; end if;
    -- Another device changed it after this one read it: the command fails whole.
    if prior.seq>base_seq and prior.device_id<>mark->>'d' then raise exception using errcode='TU001',message='exists'; end if;
    update flowme_private.tu_anchor_series_v1 s set deleted_at=now(),delete_batch=op->>'deleteBatch',seq=(mark->>'s')::bigint,
      at_ms=(mark->>'t')::bigint,device_id=mark->>'d',updated_at=now() where s.owner_id=actor and s.id=sid;
    return '{"result":"applied"}'::jsonb;
  end if;
  -- series.put: base 0 makes the row (an id in use, even deleted, is 'exists'); otherwise base is the seq the writer read.
  if had_prior and (prior.deleted_at is not null or prior.seq>base_seq and prior.device_id<>mark->>'d') or not had_prior and base_seq<>0 then
    raise exception using errcode='TU001',message='exists';
  end if;
  n_folder:=r->>'folder_id'; n_anchor:=r->>'anchor_task_id'; n_projection:=r->>'projection_id';
  n_count:=(r->>'end_count')::integer; n_until:=nullif(r->'until_offset','null'::jsonb); n_origin:=nullif(r->'origin','null'::jsonb);
  if n_folder is not null and not exists(select 1 from flowme_private.tu_folders_v1 f where f.owner_id=actor and f.id=n_folder and f.deleted_at is null) then
    raise exception using errcode='TU001',message='folder-missing';
  end if;
  -- A new or changed 이정표 is a live task; an unchanged one may be deleted (기준 날이 지워졌어요) or gone from the trash.
  if n_anchor is not null and n_anchor is distinct from (case when had_prior then prior.anchor_task_id end)
     and not exists(select 1 from flowme_private.tu_tasks_v1 t where t.owner_id=actor and t.id=n_anchor and t.deleted_at is null) then
    raise exception using errcode='TU001',message='missing';
  end if;
  if n_projection is not null and not exists(select 1 from flowme_private.tu_repeats_v1 p where p.owner_id=actor and p.id=n_projection and p.deleted_at is null) then
    raise exception using errcode='TU001',message='missing';
  end if;
  -- A projection the put lets go of must not be a deleted repeat holding a record: neither a date change nor an undo hides
  -- another device's records (the app stops such a repeat instead, compute/anchor-series-rule.ts).
  if had_prior and prior.projection_id is not null and prior.projection_id is distinct from n_projection
     and exists(select 1 from flowme_private.tu_repeats_v1 p where p.owner_id=actor and p.id=prior.projection_id and p.deleted_at is not null)
     and (exists(select 1 from flowme_private.tu_occurrences_v1 o where o.owner_id=actor and o.repeat_id=prior.projection_id and o.deleted_at is null)
       or exists(select 1 from flowme_private.tu_record_notes_v1 n where n.owner_id=actor and n.target_type='repeat' and n.target_id=prior.projection_id and n.deleted_at is null)
       or exists(select 1 from flowme_private.tu_time_blocks_v1 k where k.owner_id=actor and k.target_type='repeat' and k.target_id=prior.projection_id and k.deleted_at is null)) then
    raise exception using errcode='TU001',message='exists';
  end if;
  if had_prior and prior.folder_id is not distinct from n_folder and prior.anchor_task_id is not distinct from n_anchor
     and prior.anchor_title=r->>'anchor_title' and prior.start_unit=r->>'start_unit' and prior.start_offset=(r->>'start_offset')::integer
     and prior.end_count is not distinct from n_count and prior.until_offset is not distinct from n_until and prior.definition=r->'definition'
     and prior.projection_id is not distinct from n_projection and prior.origin is not distinct from n_origin and prior.ext=r->'ext' then
    return '{"result":"noop"}'::jsonb;
  end if;
  insert into flowme_private.tu_anchor_series_v1(owner_id,id,folder_id,anchor_task_id,anchor_title,start_unit,start_offset,end_count,until_offset,
      definition,projection_id,origin,ext,seq,at_ms,device_id)
    values(actor,sid,n_folder,n_anchor,r->>'anchor_title',r->>'start_unit',(r->>'start_offset')::integer,n_count,n_until,
      r->'definition',n_projection,n_origin,r->'ext',(mark->>'s')::bigint,(mark->>'t')::bigint,mark->>'d')
    on conflict(owner_id,id) do update set folder_id=excluded.folder_id,anchor_task_id=excluded.anchor_task_id,anchor_title=excluded.anchor_title,
      start_unit=excluded.start_unit,start_offset=excluded.start_offset,end_count=excluded.end_count,until_offset=excluded.until_offset,
      definition=excluded.definition,projection_id=excluded.projection_id,origin=excluded.origin,ext=excluded.ext,seq=excluded.seq,
      at_ms=excluded.at_ms,device_id=excluded.device_id,updated_at=now(),deleted_at=null,delete_batch=null;
  return '{"result":"applied"}'::jsonb;
end;
`;
const OP_SQL = `create or replace function flowme_private.tu_anchor_series_op_v1(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path=''
as $series$${OP_BODY}$series$;`;
const DISPATCH_BODY = `
begin
  -- 20261207130000: series.* go to tu_anchor_series_op_v1; every other op to tu_operation_internal_v1 as before.
  if op->>'kind' in ('series.put','series.delete','series.restore') then
    return flowme_private.tu_anchor_series_op_v1(op,mark);
  end if;
  return flowme_private.tu_operation_internal_v1(op,mark);
end;
`;
const DISPATCH_SQL = `create or replace function flowme_private.tu_operation_internal_v2(op jsonb, mark jsonb)
returns jsonb language plpgsql volatile security invoker set search_path=''
as $dispatch$${DISPATCH_BODY}$dispatch$;`;

const TABLE_SQL = `create table if not exists flowme_private.tu_anchor_series_v1 (
  owner_id uuid not null references flowme_private.tu_accounts_v1 on delete cascade,
  id text not null check (id ~ '^series-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  folder_id text check (char_length(folder_id) between 1 and 160),
  anchor_task_id text check (char_length(anchor_task_id) between 1 and 160),
  anchor_title text not null check (char_length(anchor_title) between 1 and 2000),
  start_unit text not null check (start_unit in ('day','week','month','monthday')),
  start_offset integer not null check (start_offset between -36500 and 36500),
  end_count integer check (end_count between 1 and 1000000),
  until_offset jsonb check (jsonb_typeof(until_offset) in ('number','object')),
  definition jsonb not null check (jsonb_typeof(definition)='object'),
  projection_id text check (char_length(projection_id) between 1 and 160),
  origin jsonb,
  ext jsonb not null default '{}'::jsonb check (jsonb_typeof(ext)='object'),
  seq bigint not null check (seq >= 0),
  at_ms bigint not null, device_id text not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  deleted_at timestamptz, delete_batch text check (char_length(delete_batch) between 1 and 160),
  primary key (owner_id,id),
  -- The folder's hard delete (trash purge, account erase) takes its series. The 이정표 and the projection have no key on
  -- purpose: a series outlives its 이정표 in the trash and after it (날짜 정하기 makes it again from anchor_title).
  foreign key (owner_id,folder_id) references flowme_private.tu_folders_v1(owner_id,id) on delete cascade,
  check (end_count is null or until_offset is null)
);
create index if not exists tu_anchor_series_owner_seq_v1 on flowme_private.tu_anchor_series_v1(owner_id,seq);
create index if not exists tu_anchor_series_anchor_v1 on flowme_private.tu_anchor_series_v1(owner_id,anchor_task_id);
create index if not exists tu_anchor_series_folder_v1 on flowme_private.tu_anchor_series_v1(owner_id,folder_id);
alter table flowme_private.tu_anchor_series_v1 enable row level security;
revoke all on flowme_private.tu_anchor_series_v1 from public,anon,authenticated,service_role;`;

// ---- tu_account_clear_v1: the new table in both allowlists (owner tables, FK children). The only existing function this
// migration changes (FLOW-A2-SPEC 3-1). The alarm bundle (20261207120000, sql-drafts/alarm-n1n2/03) appends
// 'tu_alarm_log_v1' to the same two lists; this edit works on either body.
const clear = def('flowme_private.tu_account_clear_v1');
const CLEAR_OLD = `'tu_time_blocks_v1'`, CLEAR_NEW = `'tu_time_blocks_v1','tu_anchor_series_v1'`;
const ALARM_OLD = `'tu_record_notes_v1','tu_time_blocks_v1'`, ALARM_NEW = ALARM_OLD + `,'tu_alarm_log_v1'`;
const swapAll = (s, a, b, n, label) => { const k = s.split(a).length - 1; if (k !== n) throw Error(`${label}: expected ${n}, found ${k}`); return s.split(a).join(b); };
const clearBase = md5(clear.body);
const clearAlarm = md5(swapAll(clear.body, ALARM_OLD, ALARM_NEW, 2, 'alarm lists'));
const clearMine = md5(swapAll(clear.body, CLEAR_OLD, CLEAR_NEW, 2, 'series lists'));
const clearBoth = md5(swapAll(swapAll(clear.body, ALARM_OLD, ALARM_NEW, 2, 'alarm lists'), CLEAR_OLD, CLEAR_NEW, 2, 'series lists'));
const ALARM_APPLIED_EXPECTED = 'dc133fcfb20ccf9932efb49178136188';
if (clearBase !== '2d59b4fad4cf3330c85e4b3e1646c485') throw Error('account clear base moved: ' + clearBase);
if (clearAlarm !== ALARM_APPLIED_EXPECTED) throw Error('alarm 03 applied md5 differs: ' + clearAlarm);
const CLEAR_SQL = `do $clear_lists$
declare
  object_id oid:=to_regprocedure('flowme_private.tu_account_clear_v1()');
  def text; got text;
  old_text constant text:=$q$${CLEAR_OLD}$q$;
  new_text constant text:=$q$${CLEAR_NEW}$q$;
begin
  select md5(replace(p.prosrc,E'${B}r','')) into got from pg_proc p where p.oid=object_id;
  -- Already applied (on the base body, or on the alarm bundle's): nothing to do.
  if got in ('${clearMine}','${clearBoth}') then return; end if;
  if got is null or got not in ('${clearBase}','${clearAlarm}') then
    raise exception 'BASE_CHANGED tu_account_clear_v1() expected ${clearBase} or ${clearAlarm} got %',got;
  end if;
  def:=pg_get_functiondef(object_id);
  if (length(def)-length(replace(def,old_text,'')))/length(old_text)<>2 then
    raise exception 'BASE_CHANGED tu_account_clear_v1(): two deletion allowlists expected';
  end if;
  execute replace(def,old_text,new_text);
  select md5(replace(p.prosrc,E'${B}r','')) into got from pg_proc p where p.oid=object_id;
  if got not in ('${clearMine}','${clearBoth}') then
    raise exception 'AFTER_MISMATCH tu_account_clear_v1() got %',got;
  end if;
end;
$clear_lists$;`;

// ---- Public RPCs (security invoker wrappers, as v1) and grants.
const WRAPPERS_SQL = `create or replace function public.flowme_tu_pull_v2(cursor_seq bigint, max_rows int)
returns jsonb language sql volatile security invoker set search_path = ''
as $$ select flowme_private.tu_pull_v2(cursor_seq, max_rows); $$;
create or replace function public.flowme_tu_apply_v2(batch_text text, proof text)
returns jsonb language sql volatile security invoker set search_path = ''
as $$ select flowme_private.tu_apply_v2(batch_text, proof); $$;
create or replace function public.flowme_tu_backup_v2()
returns jsonb language sql stable security invoker set search_path=''
as $rpc$ select flowme_private.tu_backup_v2(); $rpc$;
create or replace function public.flowme_tu_flow_publish_v2(command_text text,proof text) returns jsonb language sql volatile security invoker set search_path=''
as $sql$select flowme_private.tu_flow_publish_v2(command_text,proof);$sql$;`;
const INTERNAL = ['tu_anchor_series_op_v1(jsonb,jsonb)', 'tu_operation_internal_v2(jsonb,jsonb)', 'tu_page_internal_v2(bigint,bigint,integer,boolean)', 'tu_backup_document_v2()'];
const ENTRY = ['tu_pull_v2(bigint,integer)', 'tu_apply_v2(text,text)', 'tu_backup_v2()', 'tu_flow_publish_v2(text,text)'];
const PUBLIC = ['flowme_tu_pull_v2(bigint,integer)', 'flowme_tu_apply_v2(text,text)', 'flowme_tu_backup_v2()', 'flowme_tu_flow_publish_v2(text,text)'];
const GRANTS_SQL = `revoke all on function ${INTERNAL.map(s => 'flowme_private.' + s).join(', ')} from public,anon,authenticated,service_role;
revoke all on function ${ENTRY.map(s => 'flowme_private.' + s).join(', ')} from public,anon,authenticated,service_role;
grant execute on function ${ENTRY.map(s => 'flowme_private.' + s).join(', ')} to authenticated;
revoke all on function ${PUBLIC.map(s => 'public.' + s).join(', ')} from public,anon,authenticated,service_role;
grant execute on function ${PUBLIC.map(s => 'public.' + s).join(', ')} to authenticated;`;

const created = [
  { signature: 'tu_anchor_series_op_v1(jsonb,jsonb)', md5: md5(OP_BODY), sql: OP_SQL },
  { signature: 'tu_operation_internal_v2(jsonb,jsonb)', md5: md5(DISPATCH_BODY), sql: DISPATCH_SQL },
  ...[pageV2, pullV2, applyV2, documentV2, backupV2, publishV2].map(c => ({
    signature: copied[c.from].replace(c.from, c.name), md5: md5(c.body), sql: c.sql, from: c.from })),
];
const publicMd5 = {
  'flowme_tu_pull_v2(bigint,integer)': md5(' select flowme_private.tu_pull_v2(cursor_seq, max_rows); '),
  'flowme_tu_apply_v2(text,text)': md5(' select flowme_private.tu_apply_v2(batch_text, proof); '),
  'flowme_tu_backup_v2()': md5(' select flowme_private.tu_backup_v2(); '),
  'flowme_tu_flow_publish_v2(text,text)': md5('select flowme_private.tu_flow_publish_v2(command_text,proof);'),
};

const CR = "E'" + B + "r'";
const md5q = `md5(replace(p.prosrc,${CR},''))`;
const guard = `do $guard$
declare r record; got text;
begin
  -- The v1 bodies the v2 functions copy stay as they are; a different body means the copies must be made again.
  for r in select * from (values
${bases.map(b => `      ('${b.signature}','${b.md5}',null::text)`).join(',\n')},
${created.map(c => `      ('${c.signature}',null::text,'${c.md5}')`).join(',\n')}
    ) v(signature,base_md5,applied_md5) loop
    select ${md5q} into got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if got is distinct from r.base_md5 and got is distinct from r.applied_md5 then
      raise exception 'BASE_CHANGED % expected % or % got %',r.signature,r.base_md5,r.applied_md5,got;
    end if;
  end loop;
  if to_regprocedure('flowme_private.tu_repeat_valid_stage3(jsonb)') is null
     or to_regprocedure('flowme_private.tu_keys_internal_v1(jsonb,text[],text[])') is null
     or to_regprocedure('flowme_private.tu_text_internal_v1(jsonb,integer,integer)') is null
     or to_regprocedure('flowme_private.tu_uint_internal_v1(jsonb)') is null
     or to_regprocedure('flowme_private.tu_operation_internal_v1(jsonb,jsonb)') is null
     or to_regclass('flowme_private.tu_time_blocks_v1') is null or to_regclass('flowme_private.tu_record_notes_v1') is null then
    raise exception 'BASE_CHANGED helper missing';
  end if;
end;
$guard$;`;

const up = `-- 날짜 미정 일정 보관 (FLOW-A2-SPEC 3-1 묶음 A; 총괄 12/7 채택: "비공개 표 1개 + 새 함수 4개(기존 표·함수 그대로)").
-- One row = one repeat counted from an 이정표 (기준 날), kept while the 이정표 has no date and after; the repeat the screens
-- show is an ordinary tu_repeats_v1 row (its projection) the app makes from it. Mirrors lib/flow/task-unit/model/anchor-series.ts
-- (anchorSeriesDecision), model/wire.ts (series.put / series.delete / series.restore, anchorSeries rows) and
-- server/memory-backend.ts (seriesUnknown, flowSeriesUndo).
-- Generated by supabase/generators/20261207130000_anchor_series.mjs from the bodies below (rerun it to rebase).
-- Not applied by this change: the operator backs up, runs the _precheck file, applies, then runs the _verify file.
--   tu_anchor_series_v1                     new table: RLS on, no grants (only the RPC functions reach it); a folder's hard
--                                            delete cascades; the 이정표 and the projection carry no key (see the table)
--   tu_anchor_series_op_v1(jsonb,jsonb)     new: series.put / series.delete / series.restore
--   tu_operation_internal_v2(jsonb,jsonb)   new: series.* to the op above, everything else to tu_operation_internal_v1
${created.filter(c => c.from).map(c => `--   ${(c.signature + ' ').padEnd(40)}new: copy of ${c.from} (body of ${bases.find(b => b.name === c.from).file.slice(0, 14)}) plus series`).join('\n')}
--     apply: series ops are all-or-nothing with the rest of their command (phase3_compound), and a command that changes an
--     이정표's date without a series op for each of its live series is refused whole ('exists', 규칙 10) · page/pull:
--     anchorSeries rows (only once an account has one) · backup: tu_anchor_series_v1 when non-empty · flow publish: the
--     import's series, and 가져오기 되돌리기 / 다시 살리기 take them along
--   public.flowme_tu_{pull,apply,backup,flow_publish}_v2   new RPCs for apps at read level 4 (server/read-gate seriesReadOpen)
--   tu_account_clear_v1()                   replaced in place: tu_anchor_series_v1 in both allowlists (owner tables, FK children).
--     Works on the base body (${clearBase}) and on the alarm bundle's (${clearAlarm}).
-- Every v1 function stays as it is: an app below read level 4, or with FLOWME_TU_SERIES_READ off, never sees a series.
-- Rollout: T0 this → T1 FLOWME_TU_SERIES_READ=on (level-4 apps use the v2 RPCs) → T2 FLOWME_TU_SERIES_WRITE=on.
-- Rollback: supabase/rollback/${NAME}.sql (close both switches first).
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
${guard}

${TABLE_SQL}

${OP_SQL}

${DISPATCH_SQL}

${created.filter(c => c.from).map(c => c.sql).join('\n\n')}

${WRAPPERS_SQL}

${GRANTS_SQL}

${CLEAR_SQL}

notify pgrst, 'reload schema';
commit;
`;

const down = `-- Rollback of ${NAME}. First set FLOWME_TU_SERIES_WRITE and FLOWME_TU_SERIES_READ off and redeploy, so no app calls a v2
-- RPC: every app then reads and writes through the v1 functions, which this migration never changed.
-- Drops the v2 functions, the public v2 RPCs and the series op. The table goes only while it holds no row; with rows it stays,
-- unread, with its rows (HOLD: reapply this migration to read them again; no row changes here). tu_account_clear_v1 keeps
-- the table's name in its two allowlists: a listed table that does not exist changes nothing.
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
drop function if exists ${PUBLIC.map(s => 'public.' + s).join(', ')};
drop function if exists ${[...ENTRY, ...INTERNAL].map(s => 'flowme_private.' + s).join(', ')};
do $table$
begin
  if to_regclass('flowme_private.tu_anchor_series_v1') is null then return; end if;
  if exists(select 1 from flowme_private.tu_anchor_series_v1) then
    raise notice 'HOLD: tu_anchor_series_v1 holds rows; kept with its rows (FLOWME_TU_SERIES_WRITE must stay off)';
    return;
  end if;
  drop table flowme_private.tu_anchor_series_v1;
end;
$table$;
notify pgrst, 'reload schema';
commit;
`;

const allRows = [...bases.map(b => [b.signature, b.md5, b.md5]), ...created.map(c => [c.signature, '', c.md5])];
const precheck = `-- Read-only precheck for ${NAME}. Changes nothing. One line per function: BASE (before apply), APPLIED, ABSENT or CHANGED.
-- The v1 lines must read BASE before and after (this migration copies them, never changes them).
begin read only;
set local search_path=pg_catalog;
select v.signature,
       case when got is null and v.base_md5='' then 'ABSENT' when got=v.base_md5 then 'BASE' when got=v.applied_md5 then 'APPLIED' else 'CHANGED' end
         || '|' || coalesce(got,'-') as state
  from (values
${allRows.map(([sig, a, b]) => `    ('${sig}','${a}','${b}')`).join(',\n')},
    ('tu_account_clear_v1()','${clearBase}','${clearMine}'),
    ('tu_account_clear_v1() [alarm 03 first]','${clearAlarm}','${clearBoth}')
  ) v(signature,base_md5,applied_md5)
  left join lateral (select ${md5q} as got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||split_part(v.signature,' ',1))) g on true
 order by 1;
select to_regclass('flowme_private.tu_anchor_series_v1') is not null as table_exists;
rollback;
`;

const verify = `-- Read-only post-apply verification of ${NAME}. Changes nothing.
begin read only;
set local search_path=pg_catalog;
do $guard$
declare r record; got text;
begin
  for r in select * from (values
${[...bases.map(b => [b.signature, b.md5]), ...created.map(c => [c.signature, c.md5])].map(([sig, h]) => `      ('${sig}','${h}')`).join(',\n')}
    ) v(signature,want) loop
    select ${md5q} into got from pg_proc p where p.oid=to_regprocedure('flowme_private.'||r.signature);
    if got is distinct from r.want then
      raise exception 'BASE_CHANGED % expected % got %',r.signature,r.want,got;
    end if;
  end loop;
  for r in select * from (values
${Object.entries(publicMd5).map(([sig, h]) => `      ('${sig}','${h}')`).join(',\n')}
    ) v(signature,want) loop
    select ${md5q} into got from pg_proc p where p.oid=to_regprocedure('public.'||r.signature);
    if got is distinct from r.want then
      raise exception 'BASE_CHANGED public.% expected % got %',r.signature,r.want,got;
    end if;
  end loop;
  select ${md5q} into got from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_account_clear_v1()');
  if got is null or got not in ('${clearMine}','${clearBoth}') then
    raise exception 'BASE_CHANGED tu_account_clear_v1() expected ${clearMine} or ${clearBoth} got %',got;
  end if;
end;
$guard$;
do $acl$
begin
  if exists(select from (values ('anon'),('authenticated'),('service_role')) actor(role_name)
       where ${INTERNAL.map(s => `has_function_privilege(actor.role_name,'flowme_private.${s}','execute')`).join('\n          or ')}
          or has_table_privilege(actor.role_name,'flowme_private.tu_anchor_series_v1','select')
          or has_table_privilege(actor.role_name,'flowme_private.tu_anchor_series_v1','insert')
          or has_table_privilege(actor.role_name,'flowme_private.tu_anchor_series_v1','update')) then
    raise exception 'ANCHOR_SERIES_ACL_CHANGED internal';
  end if;
  if exists(select from (values ('anon'),('service_role')) actor(role_name)
       where ${[...ENTRY.map(s => 'flowme_private.' + s), ...PUBLIC.map(s => 'public.' + s)].map(s => `has_function_privilege(actor.role_name,'${s}','execute')`).join('\n          or ')}) then
    raise exception 'ANCHOR_SERIES_ACL_CHANGED entry';
  end if;
  if not (${[...ENTRY.map(s => 'flowme_private.' + s), ...PUBLIC.map(s => 'public.' + s)].map(s => `has_function_privilege('authenticated','${s}','execute')`).join('\n      and ')}) then
    raise exception 'ANCHOR_SERIES_ACL_MISSING authenticated';
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid='flowme_private.tu_anchor_series_v1'::regclass) then
    raise exception 'ANCHOR_SERIES_RLS_OFF';
  end if;
end;
$acl$;
-- How many series exist (0 until FLOWME_TU_SERIES_WRITE is turned on).
select count(*) as series, count(*) filter (where deleted_at is null) as live_series,
  count(*) filter (where deleted_at is null and projection_id is null) as waiting from flowme_private.tu_anchor_series_v1;
rollback;
`;

fs.writeFileSync(path.join(root, 'supabase/migrations', NAME + '.sql'), up);
fs.writeFileSync(path.join(root, 'supabase/rollback', NAME + '.sql'), down);
fs.writeFileSync(path.join(root, 'supabase/operator', NAME + '_precheck.sql'), precheck);
fs.writeFileSync(path.join(root, 'supabase/operator', NAME + '_verify.sql'), verify);
console.log(JSON.stringify({
  bases: bases.map(b => ({ fn: b.signature, from: b.file, md5: b.md5 })),
  created: created.map(c => ({ fn: c.signature, md5: c.md5 })),
  public: publicMd5,
  accountClear: { base: clearBase, alarm03: clearAlarm, thisOnBase: clearMine, thisOnAlarm: clearBoth },
}, null, 1));
