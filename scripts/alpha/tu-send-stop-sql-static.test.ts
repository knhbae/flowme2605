import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const prior = '20261118135916_flowme_tu_stage3.sql';
const patch = '20261118142210_flowme_tu_send_stop_v1.sql';
const sql = (dir:string, name:string) => readFileSync('supabase/'+dir+'/'+name,'utf8').replace(/\r\n/g,'\n');
function body(text:string) {
  const match=text.match(/create or replace function flowme_private\.tu_apply_v1\(batch_text text, proof text\)[\s\S]*?\$tu_apply\$;/);
  assert.ok(match);
  return match[0];
}
test('TU signing settings stop sending without changing authority, row operations, CAS or receipts',()=>{
  const previous=body(sql('migrations',prior));
  const up=sql('migrations',patch).trim();
  const down=sql('rollback',patch).trim();
  assert.equal(down,'begin;\n'+previous+'\ncommit;');
  assert.equal(up,'begin;\n'+body(up)+'\ncommit;');
  assert.equal((up.match(/\$tu_apply\$/g)??[]).length,2);
  const lines=body(up).split('\n');
  const guard="  if proof is null or proof !~ '^[0-9a-f]{64}$' then";
  const config='    return \'{"ok":false,"reason":"signing-config"}\'::jsonb;';
  const first=lines.indexOf(guard);
  assert.ok(first>0);
  assert.deepEqual(lines.slice(first,first+3),[guard,config,'  end if;']);
  lines.splice(first,3);
  const at=lines.indexOf('  if batch_text is null or pg_catalog.octet_length(batch_text) > 1000000 then');
  assert.ok(at>0);
  lines[at]=lines[at].slice(0,-5)+" or proof is null or proof !~ '^[0-9a-f]{64}$' then";
  const key=lines.findIndex(line=>line.includes('if signing_key is null'));
  assert.ok(key>0 && lines[key].includes('"signing-config"'));
  lines[key]=lines[key].replace('"signing-config"','"unavailable"');
  const mac=lines.indexOf(config);
  assert.ok(mac>key && lines[mac-1].includes("signing_key, 'sha256'),'hex') then"));
  lines[mac]=config.replace('"signing-config"','"invalid"');
  assert.equal(lines.join('\n'),previous);
});
