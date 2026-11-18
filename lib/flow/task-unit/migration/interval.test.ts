import test from 'node:test';
import assert from 'node:assert/strict';
import { createProgramPrivateSpace } from '../../integrated-poc/program-data';
import { parseProgramRepeatWords,programRepeatNextDate } from '../../integrated-poc/repeat-line';
import { textWorkspaceModel } from '../../integrated-poc/text-workspace';
import { addDays } from '../compute/dates';
import { newBatchId,newCmdId,newDeviceId,newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { isTuApplyResult } from '../model/wire';
import { intervalSchedule,lastOccurrence,nextOccurrence,occurrenceCountThrough,occurrencesBetween } from '../repeat/engine';
import { projectRepeats } from '../repeat/projection';
import { TuMemoryBackend } from '../server/memory-backend';
import { migrationRows } from './materialize';
import { planMigration } from './plan';

function migrate(label:string,start:string){
  const space=createProgramPrivateSpace(),id='synthetic-repeat-line',folder='folder-unfiled';
  const doc={id:'synthetic-doc',title:'합성 문서',folder:'미분류',folderId:folder,lines:[
    {id:'date-line',text:'['+start+']'},{id,text:'- [ ] 복습 @'+label}]};
  space.text.documents.push(doc);
  for(const item of textWorkspaceModel.parseDocument(doc,space.text).items){
    space.text.itemScopes[item.id]=folder;if(item.isCanonical)space.text.taskScopes[item.id]=folder;
  }
  const result=planMigration({space},{},1);assert.equal(result.status,'preview');
  assert.deepEqual(result.plan.blockers,[]);
  const material=migrationRows(result.plan,0,start+'T00:00:00.000Z');
  assert.equal(material.rows.repeats!.length,1);
  return {...material,repeat:material.rows.repeats![0]};
}
for(const [label,start,rounds] of [
  ['3일마다','2024-02-25',16],['2주마다','2024-01-30',16],['1개월마다','2023-01-31',20],
  ['1개월마다','2024-01-31',16],['2개월마다','2024-12-31',18],['16개월마다','2094-10-31',24],
  ['매달 말일','2024-01-31',16],['매년 2/29','2024-02-29',9],
] as const)test('migrated '+label+' from '+start+' follows the legacy calendar, including clipped rounds',()=>{
  const {repeat}=migrate(label,start),old=parseProgramRepeatWords(label)!;
  const expected:string[]=[start];
  while(expected.length<rounds){
    const day=expected.at(-1)!;expected.push(programRepeatNextDate(old,day,day));
  }
  assert.deepEqual(occurrencesBetween(repeat,start,expected.at(-1)!),expected);
  for(const [index,day] of expected.entries()){
    assert.equal(occurrenceCountThrough(repeat,day),index+1);
    assert.equal(lastOccurrence(repeat,day),day);
    assert.equal(nextOccurrence(repeat,day),day);
  }
});
for(const [label,start,done,following] of [
  ['3일마다','2026-01-01','2026-01-08','2026-01-11'],
  ['2주마다','2026-01-01','2026-01-06','2026-01-20'],
  ['1개월마다','2024-01-31','2024-02-03','2024-03-03'],
] as const)test('a late '+label+' completion changes projected and accepted dates, and undo restores the first schedule',()=>{
  const {rows,seq,repeat}=migrate(label,start),owner='synthetic-interval',deviceId=newDeviceId();
  const at=Date.parse(done+'T12:00:00Z'),server=new TuMemoryBackend([owner],()=>at);
  server.installMigration(owner,rows,seq,1);
  const send=(op:TuOp)=>{
    const reply=server.handle(owner,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),
      deviceId,commands:[{cmdId:newCmdId(),ops:[op]}]}});
    assert.ok(isTuApplyResult(reply)&&reply.ok);return reply.value.results[0];
  };
  const h=()=>({id:repeat.id,at,opId:newOpId()});
  const complete:TuOp={...h(),kind:'occ.put',day:start,base:0,value:{status:'done',done_on:done}};
  assert.equal(send(complete).result,'applied');
  const view=()=>server.inspectMigration(owner).rows.occurrences??[];
  const effective=intervalSchedule(repeat,view());
  assert.equal(nextOccurrence(effective,done),following);
  assert.equal(programRepeatNextDate(parseProgramRepeatWords(label)!,start,done),following);
  assert.deepEqual(projectRepeats([repeat],view(),start,following,done).map(r=>[r.day,r.status]),[[start,'done'],[following,'open']]);
  const between=addDays(following,-1);
  assert.equal(send({...h(),kind:'occ.put',base:0,day:between,value:{percent:50}}).reason,'date');
  assert.equal(send({...h(),kind:'occ.put',base:0,day:following,value:{percent:50}}).result,'applied');
  assert.equal(send({...h(),kind:'stage3.undo',undoOf:complete.opId}).result,'applied');
  assert.deepEqual(occurrencesBetween(intervalSchedule(repeat,view()),start,start),[start]);
  assert.ok(projectRepeats([repeat],view(),following,following,done).some(r=>r.day===following&&r.percent===50));
});

test('earlier imported history does not shift the next date and a completion outside the supported calendar yields no new round',()=>{
  const {repeat}=migrate('3일마다','9999-12-28');
  const occurrence={repeat_id:repeat.id,day:'9999-12-27',done_on:'9999-12-31',status:'done' as const,
    percent:100,title_snapshot:'복습',done_item_ids:[],detached_task_id:null,memo:null,time:null,ext:{},
    created_at:'9999-12-27T00:00:00Z',updated_at:'9999-12-27T00:00:00Z',deleted_at:null,seq:1,at_ms:1,device_id:'migration'};
  assert.equal(intervalSchedule(repeat,[occurrence]),repeat);
  const finished=intervalSchedule(repeat,[{...occurrence,day:repeat.start_date}]);
  assert.equal(nextOccurrence(finished,'9999-12-31'),null);
});
