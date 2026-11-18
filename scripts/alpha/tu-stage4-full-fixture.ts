import assert from 'node:assert/strict';
import {createProgramPrivateSpace} from '../../lib/flow/integrated-poc/program-data';
import {textWorkspaceModel} from '../../lib/flow/integrated-poc/text-workspace';
import {previewSource,type VerifiedCommit} from '../../lib/flow/task-unit/migration/session';
import {runMigration} from '../../lib/flow/task-unit/server/migration-service';
import {addDays} from '../../lib/flow/task-unit/compute/dates';

// Use the normal server verifier and materializer so the dry run cannot hand-invent a passing row shape.
export async function stage4FullFixture(day='2099-11-18'){
  const space=createProgramPrivateSpace();
  const folder='fixture-folder',unfiled='folder-unfiled';
  space.text.folders.push({id:folder,title:'시험 폴더',parentId:null});
  space.text.folders.push({id:'target-folder',title:'다른 시험 폴더',parentId:null});
  const raw=['['+day+']','날짜 메모','- /시험 폴더','  - [ ] 부모 작업','    - 메모: 두 칸  유지',
    '    - [x] 딸린 작업','- [x] 별도로 끝낸 일','[미정]','- [ ] 날짜 없는 일'];
  for(const id of ['dry-a','dry-b']){
    const doc={id,title:'같은 합성 문서',folder:'미분류',folderId:unfiled,lines:raw.map((text,index)=>({id:id+'-'+index,text}))};
    space.text.documents.push(doc);
    for(const item of textWorkspaceModel.parseDocument(doc,space.text).items){
      space.text.itemScopes[item.id]=unfiled;if(item.isCanonical)space.text.taskScopes[item.id]=unfiled;
    }
  }
  for(const id of ['dry-a-6','dry-a-8'])space.text.itemScopes[id]=space.text.taskScopes[id]='target-folder';
  space.text.progressRecords.push({taskId:'dry-a-3',date:addDays(day,-1),percent:35});
  const source={account:{space},revision:7,sourceToken:'0'.repeat(64)};
  const deviceLines=[
    {doc_id:'dry-a',line_index:3,raw:'기기에서만 써 둔 날짜 글'},
    {doc_id:'dry-a',line_index:3,raw:'기기에서만 써 둔 폴더 글'},
  ];
  const first=previewSource(source,{},deviceLines);assert.equal(first.status,'questions');
  assert.equal(first.questions.duplicates.length,1);assert.ok(first.questions.folderLines>0);
  const answers={documents:[{pair:first.questions.duplicates[0].pair,keep:'dry-a'}],pendingFolders:'match' as const};
  const preview=previewSource(source,answers,deviceLines);assert.equal(preview.status,'preview');assert.deepEqual(preview.plan.blockers,[]);
  let verified:VerifiedCommit|undefined;
  const result=await runMigration({kind:'commit',id:'00000000-0000-4000-8000-000000000004',expectedRevision:7,
    sourceToken:source.sourceToken,previewDigest:preview.previewDigest,answers,deviceLines},{
    read:async()=>({ok:true,value:source}),action:async()=>{throw Error('unexpected write');},
    commit:async input=>{verified=input;return {ok:true,value:true};},
  });
  assert.ok(result.ok&&verified);
  const {rows,plan,checks}=verified;
  assert.ok(plan.counts.tasks>1&&plan.counts.subtasks&&plan.counts.done&&plan.counts.dayRecords&&plan.counts.dayMemos&&plan.counts.folders);
  assert.equal(plan.repeats.length,0);
  return {space,answers,deviceLines,plan,checks,rows};
}
