import assert from 'node:assert/strict';
import test from 'node:test';
import { createProgramPrivateSpace } from '../../integrated-poc/program-data';
import { planMigration, verifyMigration } from './index';

// Opt-in because a shared development machine may also serve the existing Alpha.
test('로컬 합성 문서 100개 × 1,200줄, 진행 기록 10,000개', {skip:process.env.FLOWME_TU_LARGE_REHEARSAL!=='1'},()=>{
  const space=createProgramPrivateSpace(), size=1200;
  for (let d=0;d<100;d++) {
    const id='synth-doc-'+d, task=id+'-1';
    const lines=Array.from({length:size},(_,i)=>({id:id+'-'+i,
      text:i===0?'[2099-01-01]':i===1?'- [ ] 가상 작업 '+d:'메모 '+d+'·'+i}));
    space.text.documents.push({id,title:'가상 문서 '+d,folder:'미분류',folderId:'folder-unfiled',lines});
    space.text.taskScopes[task]=space.text.itemScopes[task]='folder-unfiled';
    for(let j=0;j<100;j++) {
      const date=new Date(Date.UTC(2098,0,j+1)).toISOString().slice(0,10);
      space.text.progressRecords.push({taskId:task,date,percent:j});
    }
  }
  const start=performance.now(),r=planMigration({space},{},1);assert.equal(r.status,'preview');
  const calcMs=Math.round(performance.now()-start);
  const verifyStart=performance.now(),checks=verifyMigration({space},{},r.plan);
  const verifyMs=Math.round(performance.now()-verifyStart);
  assert.deepEqual(Object.values(checks),Array(9).fill(true));
  assert.deepEqual(r.plan.blockers,[]);assert.equal(r.plan.counts.lines,120000);assert.equal(r.plan.counts.dayRecords,10000);
  console.log(JSON.stringify({documents:100,lines:r.plan.counts.lines,records:r.plan.counts.dayRecords,checks:9,calcMs,verifyMs,
    previewBytes:Buffer.byteLength(JSON.stringify(r.plan)),maxRssKiB:process.resourceUsage().maxRSS}));
});
