import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {allBackupColumns} from '../../lib/flow/task-unit/server/backup-format';

const base='20261119160300_flowme_tu_flows_v1';
const read=(p:string)=>readFileSync(resolve('supabase',p),'utf8').replace(/\r/g,'');
const up=read('migrations/'+base+'.sql'),down=read('rollback/'+base+'.sql'),dry=read('dryrun/'+base+'.dryrun.sql');
const prev=read('migrations/20261118152537_flowme_tu_backup_v1.sql');
const chunk=(s:string,start:string,end:string)=>{const a=s.indexOf(start),b=s.indexOf(end,a+start.length);assert.ok(a>=0&&b>a);return s.slice(a,b);};
test('stage6 SQL default is closed, published projection is explicit and old versions are immutable',()=>{
  const pub=chunk(up,'as $pub$','$pub$;');
  for(const name of ['tu_flows_v1','tu_flow_versions_v1']){
    assert.ok(up.includes('alter table flowme_private.'+name+' force row level security'));
    assert.ok(down.includes('drop table flowme_private.'+name));
  }
  assert.ok(up.includes("old.status='published'"));assert.ok(up.includes('unique(flow_id,number)'));
  assert.ok(pub.includes("not h.archived and v.status='published' and v.id=h.current_version_id"));
  assert.ok(pub.includes('(source_version is null or source_version=v.id)'));assert.ok(pub.includes('v.owner_id=h.owner_id'));
  assert.doesNotMatch(pub,/to_jsonb\(|v\.ext|author_id|v\.created_at|h\.source_folder_id/);
  for(const field of ['authorLabel','sourceUrl','subchecks','untilOffset','weekdays','dueOffset','publishedAt'])assert.ok(pub.includes("'"+field+"'"));
  assert.doesNotMatch(up,/grant\s+execute[^;]*\bto\s+anon/i);
  assert.ok(read('approval/step6-open-public-read.sql').includes(' to anon'));
  assert.ok(read('approval/step6-close-public-read.sql').includes(' from anon'));
});
test('stage6 writes bind owner, actor session, epoch, duplicate receipt, owner cursor and public edition under lock',()=>{
  const body=chunk(up,'as $write$','$write$;');
  assert.match(body,/actor uuid:=auth.uid\(\)/);assert.match(body,/flowme-tu-flow\/1/);
  assert.equal((body.match(/live_session_v1\(\) is not true/g)||[]).length,2);
  assert.ok(body.indexOf('for update;')<body.indexOf('select o.* into prior'));
  assert.ok(body.indexOf('idempotency-conflict')<body.indexOf("p->>'from'"));
  assert.match(body,/v\.id=h\.current_version_id and v\.status='published'[\s\S]*h\.id=key_flow and not h\.archived[\s\S]*h\.current_version_id=key_ver\) for share of h;/);
  for(const [key,native] of Object.entries({heads:'flows',versions:'flow_versions',folders:'folders',tasks:'tasks',repeats:'repeats',occurrences:'occurrences',imports:'flow_imports'})){
    const insert=chunk(body,'insert into flowme_private.tu_'+native+'_v1(',';\n');
    assert.ok(insert.includes('select actor,'));assert.ok(insert.includes("data_rows->'"+key+"'"));assert.ok(insert.includes('on conflict(owner_id,'));
  }
  assert.ok(body.indexOf('insert into flowme_private.tu_flow_imports_v1(')<body.indexOf('insert into flowme_private.tu_tasks_v1('));
  assert.match(up,/tu_operation_before_flow_v1\(op,mark\)[\s\S]*i\.anchor_date<t\.do_date/);
  assert.match(down,/rename to tu_operation_internal_v1/);
});
test('stage6 backup explicitly selects all 15 owner-scoped tables, rollback restores the 13-table materializer, dryrun always rolls back',()=>{
  const doc=chunk(up,'as $backup$','$backup$;'),undo=chunk(down,'as $backup$','$backup$;');
  assert.equal(undo,chunk(prev,'as $backup$','$backup$;'));assert.equal(Object.keys(allBackupColumns).length,15);
  for(const [name,columns] of Object.entries(allBackupColumns)){
    const part=chunk(doc,"'"+name+"',coalesce(",") row_data)");
    assert.ok(part.includes('from flowme_private.'+name+' r where r.owner_id=actor'));
    for(const col of columns.split(' '))assert.ok(part.replaceAll('"','').includes('r.'+col),name+'.'+col);
  }
  assert.match(doc,/flowme-tu-backup\/2/);assert.match(dry,/^begin;/m);assert.match(dry,/rollback;\s*$/);
  assert.match(dry,/draft rejected/);assert.match(dry,/published version changed/);assert.match(dry,/other owner changed/);assert.match(dry,/receipt lost/);
});
