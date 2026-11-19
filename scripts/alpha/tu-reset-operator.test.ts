import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

test('practice reset refuses both live and restorable imports owned by another account before deletion',()=>{
  const sql=readFileSync('supabase/operator/tu-reset-test-account.sql','utf8').replace(/--[^\n]*/g,'');
  const beforeDelete=sql.slice(0,sql.indexOf('delete from flowme_private.tu_accounts_v1'));
  assert.match(beforeDelete,/tu_flows_v1 f where f\.owner_id=target_id/);
  assert.match(beforeDelete,/i\.owner_id<>target_id and i\.flow_ref#>>'\{flow,flowId\}'=any\(target_flow_ids\)/);
  assert.match(beforeDelete,/m\.owner_id<>target_id[\s\S]*tu_account_redact_v1\(m\.discarded,target_flow_ids\) is distinct from m\.discarded[\s\S]*raise exception/);
  assert.doesNotMatch(sql,/\bupdate\s+flowme_private\.|\b(?:update|delete from)\s+public\.flowme_alpha_accounts/i);
});
