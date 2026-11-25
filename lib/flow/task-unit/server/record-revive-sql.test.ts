/**
 * 20261125160000_flowme_tu_record_revive_v1 (총괄 11/25, Neon r6g P2): a static check of its three files. Each runs alone in the SQL
 * Editor (one transaction); the migration and its dry run stop unless both record-version trigger functions have the body
 * 20261124140000 wrote (the production md5s of 11/25) or the migration's own, and both triggers are in place; the rollback puts
 * the 20261124140000 bodies back verbatim; nothing but the two function bodies changes. Played on a local Postgres 17 by the
 * dev-A harness (apply, rollback before 20261124140000's, refused while that is rolled back, re-apply, once more).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const root=join(__dirname,'../../../..'),name='20261125160000_flowme_tu_record_revive_v1';
const read=(p:string)=>readFileSync(join(root,p),'utf8').replace(/\r\n/g,'\n');
const migration=read('supabase/migrations/'+name+'.sql'),rollback=read('supabase/rollback/'+name+'.sql'),dryrun=read('supabase/dryrun/'+name+'.dryrun.sql');
const previous=read('supabase/migrations/20261124140000_flowme_tu_progress_v1.sql');
const md5=(s:string)=>createHash('md5').update(s,'utf8').digest('hex');
const fns=['tu_day_record_version_v1','tu_occ_record_version_v1'];
// Production, 11/25 15:3x (db-backups/20261125-progress-v1/local-prosrc-md5.tsv).
const production:Record<string,string>={tu_day_record_version_v1:'940039fe6cabffff40b78ceba0d17f72',tu_occ_record_version_v1:'f4ed8052785abe4bd9243b605aef8ff6'};
function block(sql:string,fn:string){
  const i=sql.indexOf('create or replace function flowme_private.'+fn+'(');
  assert.ok(i>=0,fn);
  const tag=/\nas (\$[a-z0-9_]*\$)/.exec(sql.slice(i))![1];
  const a=sql.indexOf(tag,i)+tag.length,end=sql.indexOf(tag,a);
  return {text:sql.slice(i,end+tag.length),body:sql.slice(a,end)};
}
const statements=(sql:string)=>sql.replace(/--[^\n]*/g,'').replace(/\$([a-z0-9_]*)\$[\s\S]*?\$\1\$/g,()=>'<body>').split(';').map(s=>s.trim().toLowerCase()).filter(Boolean);

test('revive: 20261124140000 wrote the production bodies of both trigger functions',()=>{
  for(const fn of fns)assert.equal(md5(block(previous,fn).body),production[fn],fn);
});
test('revive: one transaction each; only the two function bodies change',()=>{
  for(const [label,sql] of [['migration',migration],['rollback',rollback]] as const){
    const st=statements(sql);
    assert.equal(st[0],'begin',label);assert.equal(st.at(-1),'commit',label);
    assert.ok(st.includes("set local lock_timeout='2s'"),label);
    const rest=st.filter(s=>!['begin','commit',"set local lock_timeout='2s'"].includes(s));
    assert.equal(rest.length,3,label+': the guard and two functions');
    assert.ok(rest[0].startsWith('do <body>'),label+': the guard first');
    assert.deepEqual(rest.slice(1).map(s=>s.slice(0,60)),fns.map(fn=>('create or replace function flowme_private.'+fn+'()').slice(0,60)),label);
  }
});
test('revive: the guard takes the production bodies or the new ones, checks both triggers, stops with BASE_CHANGED',()=>{
  const guard=(sql:string)=>sql.slice(sql.indexOf('do $base$'),sql.indexOf('end;$base$;'));
  for(const [label,sql] of [['migration',migration],['dry run',dryrun],['rollback',rollback]] as const){
    const g=guard(sql);
    for(const fn of fns){
      const line=g.split('\n').find(l=>l.startsWith("  ('"+fn+"',"))!;
      assert.ok(line,label+' '+fn);
      assert.ok(line.includes("'"+production[fn]+"'"),label+' '+fn+': production body');
      assert.ok(line.includes("'"+md5(block(migration,fn).body)+"'"),label+' '+fn+': the new body (running again is harmless)');
    }
    assert.match(g,/raise exception 'BASE_CHANGED: %'/);
    assert.match(g,/pg_catalog\.pg_trigger/);
    assert.match(g,/trigger missing/);
  }
  assert.equal(guard(migration),guard(dryrun));
});
test('revive: a row that comes back from deleted is a new row; a round\'s deletion is no record write',()=>{
  for(const fn of fns){
    const b=block(migration,fn).body;
    assert.match(b,/if OLD\.deleted_at is not null and NEW\.deleted_at is null then/);
    assert.ok(b.indexOf('ext#>>\'{version,row}\'')<b.indexOf('OLD.deleted_at is not null'),fn+': an undo keeps what it puts back, first');
    assert.match(b,/then NEW\.seq else 0 end\);\n    return NEW;/);
  }
  const occ=block(migration,'tu_occ_record_version_v1').body;
  assert.doesNotMatch(occ,/NEW\.deleted_at\)\s*\n?\s*is distinct from/);
});
test('revive: the rollback puts the 20261124140000 bodies back verbatim; the dry run runs the change and rolls back',()=>{
  for(const fn of fns){
    assert.equal(block(rollback,fn).text,block(previous,fn).text,fn);
    assert.equal(block(dryrun,fn).text,block(migration,fn).text,fn);
  }
  assert.match(dryrun,/raise exception 'DRYRUN_OK day=% occ=%'/);
  assert.match(dryrun,/\nrollback;\n$/);
  assert.doesNotMatch(dryrun,/\ncommit;/);
});
