import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, weekday } from '../compute/dates';
import { buildRepeatProgressTimeline } from '../compute/progress-notes';
import type { TuRepeat,TuOccurrence,TuRepeatRule } from '../model/stage3';
import { latestMissed, lastOccurrence, occurrenceCountThrough, occurrencesBetween, repeatUnit, ruleLabel } from './engine';
import { describeOccurrence, missedRepeats, projectRepeats, resolveRepeatOccurrence } from './projection';

function series(rule:TuRepeatRule,start_date='2026-11-18',extra:Partial<TuRepeat>={}):TuRepeat{
  return {id:'r',title:'반복',seq:1,stopped_on:null,deleted_at:null,delete_batch:null,prev_repeat_id:null,origin:null,ext:{},groups:{},
    created_at:start_date,updated_at:start_date,folder_id:null,memo:null,notify_off:false,time:'09:15',checklist:[],ends:{kind:'none'},rule,start_date,...extra};
}
const touched=(repeat:TuRepeat,day:string,extra:Partial<TuOccurrence>={}):TuOccurrence=>({repeat_id:repeat.id,day,seq:1,
  status:'done',percent:100,memo:null,time:null,title_snapshot:'끝냈을 때 제목',done_item_ids:[],detached_task_id:null,done_on:day,ext:{},
  at_ms:0,device_id:'a',created_at:day,updated_at:day,deleted_at:null,...extra});
test('daily, weekdays and multiple weekdays honor their creation boundary and exact window',()=>{
  const week=series({freq:'weekly',weekdays:[4,1]});
  assert.deepEqual(occurrencesBetween(week,'2026-11-01','2026-11-25'),['2026-11-19','2026-11-23']);
  assert.deepEqual(occurrencesBetween(series({freq:'weekdays'}),'2026-11-20','2026-11-23'),['2026-11-20','2026-11-23']);
  assert.deepEqual(occurrencesBetween(series({freq:'daily'}),'2027-11-18','2027-11-18'),['2027-11-18']);
  assert.equal(ruleLabel(week.rule),'매주 월·목');
});
test('weekly and monthly units start at the first anchor on or after creation',()=>{
  const week=series({freq:'weekly',period_only:true}),month=series({freq:'monthly',period_only:true});
  assert.equal(repeatUnit(week.rule),'week');assert.equal(repeatUnit(month.rule),'month');
  assert.deepEqual(occurrencesBetween(week,'2026-11-01','2026-11-30'),['2026-11-23','2026-11-30']);
  assert.deepEqual(occurrencesBetween(month,'2026-11-01','2027-01-02'),['2026-12-01','2027-01-01']);
  assert.equal(latestMissed(week,[],'2026-11-29'),null);assert.equal(latestMissed(month,[],'2026-12-31'),null);
});
test('29th, 30th and 31st clamp without drifting through leap years and century boundaries',()=>{
  for(const n of [29,30,31]){
    const r=series({freq:'monthly',month_day:n},'1900-01-01');
    for(const [year,feb] of [['1900','28'],['2000','29'],['2027','28'],['2028','29']]){
      assert.deepEqual(occurrencesBetween(r,year+'-02-01',year+'-04-30'),[year+'-02-'+feb,year+'-03-'+n,year+'-04-'+Math.min(n,30)]);
    }
  }
  const r=series({freq:'yearly',month:2,month_day:29},'2024-02-29');
  assert.deepEqual(occurrencesBetween(r,'2026-01-01','2028-12-31'),['2026-02-28','2027-02-28','2028-02-29']);
});
test('nth and last weekday respect missing fifth weeks and finite occurrence counts',()=>{
  const r=series({freq:'monthly',nth:{week:5,weekday:1}},'2026-01-01',{ends:{kind:'count',count:3}});
  assert.deepEqual(occurrencesBetween(r,'2026-06-01','2036-12-31'),['2026-06-29','2026-08-31']);
  assert.equal(lastOccurrence(r,'2100-01-01'),'2026-08-31');assert.equal(occurrenceCountThrough(r,'2026-05-01'),1);
  const last=series({freq:'monthly',nth:{week:-1,weekday:5}},'2024-01-01');
  assert.deepEqual(occurrencesBetween(last,'2026-11-01','2026-12-31'),['2026-11-27','2026-12-25']);
});
test('far future count agrees with independent weekday calendar enumeration',()=>{
  for(const wd of [1,4,7]){
    const r=series({freq:'monthly',nth:{week:5,weekday:wd}},'1999-09-29');
    let observed=0;
    for(let day=r.start_date;day<='2004-03-31';day=addDays(day,1)){
      if(+day.slice(8)>=29 && weekday(day)===wd)observed++;
      if(+day.slice(8)===1 || +day.slice(8)>=28)assert.equal(occurrenceCountThrough(r,day),observed,day);
    }
    assert.equal(occurrenceCountThrough(r,'2404-03-31')-occurrenceCountThrough(r,'2004-03-31'),1671);
  }
});
test('until is inclusive, stop is exclusive, count is global even when the displayed year is distant',()=>{
  const r=series({freq:'weekly',weekdays:[3]});
  assert.deepEqual(occurrencesBetween({...r,ends:{kind:'until',date:'2026-11-25'}},r.start_date,'2040-12-31'),['2026-11-18','2026-11-25']);
  assert.deepEqual(occurrencesBetween({...r,stopped_on:'2026-11-25'},r.start_date,'2040-12-31'),['2026-11-18']);
  assert.deepEqual(occurrencesBetween({...r,ends:{kind:'count',count:2}},'2040-01-01','2040-12-31'),[]);
  assert.deepEqual(occurrencesBetween({...r,deleted_at:'x'},r.start_date,'2040-12-31'),[]);
});
test('one missed date lasts until the next occurrence, resolved or detached dates never fall back to an older one',()=>{
  const r=series({freq:'weekly',weekdays:[2]},'2026-11-01'),day='2026-11-17';
  assert.equal(latestMissed(r,[],'2026-11-18'),day);assert.equal(latestMissed(r,[],'2026-11-24'),null);
  for(const status of ['done','skipped','detached'] as const)assert.equal(latestMissed(r,[touched(r,day,{status})],'2026-11-19'),null);
  assert.equal(latestMissed(r,[touched(r,day,{deleted_at:day})],'2026-11-18'),day);
  assert.equal(describeOccurrence(r,day,undefined,'2026-11-24').status,'missed');
  const ended={...r,ends:{kind:'count' as const,count:1}};
  assert.equal(latestMissed(ended,[],'2026-11-20'),null);assert.equal(describeOccurrence(ended,'2026-11-03',undefined,'2026-11-20').status,'missed');
});
test('displaying a distant year creates no durable occurrences; history uses snapshots after a rule closes or is deleted',()=>{
  const r=series({freq:'daily'}),rows:TuOccurrence[]=[],future=projectRepeats([r],rows,'2030-01-01','2030-01-31','2026-11-18');
  assert.equal(future.length,31);assert.equal(rows.length,0);assert.equal(future[0].occurrence,undefined);
  const entry=touched(r,'2026-11-20',{title_snapshot:'옛 제목',time:null});
  for(const old of [{...r,title:'바뀐 제목',deleted_at:'x'},{...r,title:'바뀐 제목',stopped_on:'2026-11-21'}]){
    const history=projectRepeats([old],[entry],entry.day,entry.day,'2026-12-01')[0];
    assert.equal(history.title,'옛 제목');assert.equal(history.time,null);assert.equal(history.status,'done');
  }
  const detached=touched(r,'2026-11-18',{status:'detached'});assert.equal(projectRepeats([r],[detached],detached.day,detached.day).length,0);
});
test('pre-edited future snapshots remain in storage but do not duplicate a replacement rule or reappear after stopping',()=>{
  const old=series({freq:'daily'},'2026-11-18',{stopped_on:'2026-11-25'});
  const next=series({freq:'daily'},'2026-11-25',{id:'r2',prev_repeat_id:'r',title:'새 규칙'});
  const touch=touched(old,'2026-11-26',{status:'open',title_snapshot:'보관된 예전 회차'});
  assert.deepEqual(projectRepeats([old,next],[touch],touch.day,touch.day,'2026-11-24').map(r=>r.title),['새 규칙']);
  assert.deepEqual(projectRepeats([old],[touch],touch.day,touch.day,'2026-11-24'),[]);
  assert.equal(touch.title_snapshot,'보관된 예전 회차');
});
test('a saved occurrence owns its past or current day across multiple splits, independently of unrelated repeats and input order',()=>{
  const day='2026-11-18',old=series({freq:'weekly',weekdays:[3]},day,{stopped_on:day});
  const middle={...old,id:'middle',prev_repeat_id:old.id};
  const replacement={...middle,id:'new',prev_repeat_id:middle.id,stopped_on:null};
  const separate={...replacement,id:'another',prev_repeat_id:null};
  for(const status of ['open','done','skipped','detached'] as const){
    const record=touched(old,day,{status,title_snapshot:'기록 제목',time:'08:40',percent:status==='done'?100:35});
    const rows=projectRepeats([replacement,separate,middle,old],[record],day,day,day);
    assert.deepEqual(rows.map(r=>r.repeat.id).sort(),status==='detached'?['another']:['another','r']);
    if(status!=='detached')assert.equal(rows.find(r=>r.repeat.id==='r')?.occurrence,record);
    const missed=missedRepeats([replacement,middle,old],[record],'2026-11-19');
    assert.deepEqual(missed.map(r=>[r.repeat.id,r.day]),status==='open'?[['r',day]]:[]);
    assert.deepEqual(projectRepeats([old],[record],day,day,'2026-11-19').map(r=>r.repeat.id),status==='detached'?[]:['r']);
  }
});
test('when both old and split repeats already have records on the same day, projection picks the later record consistently',()=>{
  const day='2026-11-27';
  const old=series({freq:'weekdays'},'2026-11-01',{id:'r-old',title:'물 마시기',stopped_on:day,ends:{kind:'until',date:'2026-11-26'},goal:{target:3,unit:'회'}});
  const next=series({freq:'weekdays'},day,{id:'r-new',prev_repeat_id:old.id,title:'물 마시기',stopped_on:null,goal:{target:3,unit:'회'}});
  const oldOcc=touched(old,day,{status:'open',amount:1,percent:33,seq:852,at_ms:Date.parse('2026-11-27T01:57:00Z'),updated_at:'2026-11-27T01:57:00Z',title_snapshot:'물 마시기'});
  const newOcc=touched(next,day,{status:'done',amount:5,percent:100,seq:860,at_ms:Date.parse('2026-11-27T02:08:00Z'),updated_at:'2026-11-27T02:08:00Z',title_snapshot:'물 마시기'});

  // Regardless of input order, only the later record (r-new, amount 5, done) is projected.
  for(const order of [[old,next],[next,old]]){
    const rows=projectRepeats(order,[oldOcc,newOcc],day,day,day);
    assert.equal(rows.length,1);
    assert.equal(rows[0].repeat.id,next.id);
    assert.equal(rows[0].occurrence?.amount,5);
    assert.equal(rows[0].status,'done');
    assert.deepEqual(missedRepeats(order,[oldOcc,newOcc],'2026-11-28'),[]);
  }

  // If old repeat's record is actually later, old wins instead.
  const laterOldOcc={...oldOcc,amount:2,percent:66,seq:865,at_ms:Date.parse('2026-11-27T02:15:00Z'),updated_at:'2026-11-27T02:15:00Z'};
  const oldWins=projectRepeats([old,next],[laterOldOcc,newOcc],day,day,day);
  assert.equal(oldWins.length,1);
  assert.equal(oldWins[0].repeat.id,old.id);
  assert.equal(oldWins[0].occurrence?.amount,2);

  // Multi-hop split A -> B -> C with records on A (earlier) and B (later) and none on C: B wins.
  const third={...next,id:'r-third',prev_repeat_id:next.id};
  const bStopped={...next,stopped_on:day,ends:{kind:'until' as const,date:'2026-11-26'}};
  const multi=projectRepeats([third,old,bStopped],[oldOcc,newOcc],day,day,day);
  assert.equal(multi.length,1);
  assert.equal(multi[0].repeat.id,bStopped.id);
  assert.equal(multi[0].occurrence?.amount,5);
});
test('same-day split selection ranks unsent local first, then server seq, updated_at, and split depth (ignoring at_ms)',()=>{
  const day='2026-11-27';
  const old=series({freq:'weekdays'},'2026-11-01',{id:'r-old',title:'물 마시기',stopped_on:day,ends:{kind:'until',date:'2026-11-26'},goal:{target:3,unit:'회'}});
  const next=series({freq:'weekdays'},day,{id:'r-new',prev_repeat_id:old.id,title:'물 마시기',stopped_on:null,goal:{target:3,unit:'회'}});

  // 1. Slow device clock: B has earlier at_ms (10:56) than A (10:57), but higher server seq (861 > 852) -> B wins.
  const occA=touched(old,day,{status:'open',amount:2,percent:66,seq:852,at_ms:Date.parse('2026-11-27T01:57:00Z'),updated_at:'2026-11-27T01:57:00Z'});
  const occB=touched(next,day,{status:'done',amount:3,percent:100,seq:861,at_ms:Date.parse('2026-11-27T01:56:00Z'),updated_at:'2026-11-27T02:06:00Z'});
  for(const order of [[old,next],[next,old]]){
    const rows=projectRepeats(order,[occA,occB],day,day,day);
    assert.equal(rows.length,1);
    assert.equal(rows[0].repeat.id,next.id);
    assert.equal(rows[0].occurrence?.seq,861);
    assert.equal(rows[0].status,'done');
    assert.equal(resolveRepeatOccurrence(order,[occA,occB],old,day,day).repeat.id,next.id);
    assert.equal(resolveRepeatOccurrence(order,[occA,occB],next,day,day).repeat.id,next.id);
  }

  // 2. Equal seq -> updated_at wins (still ignoring at_ms); equal seq + updated_at -> deeper split wins.
  const sameSeqA={...occA,seq:900,at_ms:Date.parse('2026-11-27T09:00:00Z'),updated_at:'2026-11-27T02:00:00Z'};
  const sameSeqB={...occB,seq:900,at_ms:Date.parse('2026-11-27T01:00:00Z'),updated_at:'2026-11-27T02:05:00Z'};
  assert.equal(resolveRepeatOccurrence([old,next],[sameSeqA,sameSeqB],old,day,day).repeat.id,next.id);
  const sameTimeA={...sameSeqA,updated_at:'2026-11-27T02:05:00Z'};
  assert.equal(resolveRepeatOccurrence([old,next],[sameTimeA,sameSeqB],old,day,day).repeat.id,next.id);

  // 3. Local unsent occurrence (seq: 0) beats any server-confirmed occurrence even with earlier updated_at and at_ms.
  const unsentA=touched(old,day,{status:'done',amount:3,percent:100,seq:0,at_ms:Date.parse('2026-11-27T01:40:00Z'),updated_at:'2026-11-27T01:40:00Z'});
  const syncedB=touched(next,day,{status:'open',amount:2,percent:66,seq:861,at_ms:Date.parse('2026-11-27T02:10:00Z'),updated_at:'2026-11-27T02:10:00Z'});
  for(const order of [[old,next],[next,old]]){
    const rows=projectRepeats(order,[unsentA,syncedB],day,day,day);
    assert.equal(rows.length,1);
    assert.equal(rows[0].repeat.id,old.id);
    assert.equal(rows[0].occurrence?.seq,0);
    assert.equal(rows[0].status,'done');
    assert.equal(resolveRepeatOccurrence(order,[unsentA,syncedB],next,day,day).repeat.id,old.id);
  }
  const unsentB=touched(next,day,{status:'done',amount:3,percent:100,seq:0,at_ms:Date.parse('2026-11-27T01:30:00Z'),updated_at:'2026-11-27T01:30:00Z'});
  assert.equal(resolveRepeatOccurrence([old,next],[occA,unsentB],old,day,day).repeat.id,next.id);
});
test('purged predecessor repeat keeps its occurrence in lineage history and progress timeline',()=>{
  const today='2026-11-27';
  const repA=series({freq:'weekdays'},'2026-09-01',{
    id:'repeat-00000000-0000-4000-9000-000000000001',
    title:'물 마시기',
    stopped_on:'2026-09-30',
    deleted_at:'2026-10-01T00:00:00Z',
    goal:{target:3,unit:'회'},
  });
  const repB=series({freq:'weekdays'},'2026-09-30',{
    id:'repeat-00000000-0000-4000-9000-000000000002',
    prev_repeat_id:repA.id,
    title:'물 마시기',
    goal:{target:3,unit:'회'},
  });
  const occA=touched(repA,'2026-09-29',{
    status:'done',
    percent:100,
    amount:3,
    seq:852,
    done_kind:'full',
    updated_at:'2026-09-29T01:57:00Z',
    deleted_at:null,
    ext:{},
  });
  const expected=[{
    day:'2026-09-29',
    dayLabel:'9/29',
    valueLabel:'3/3회',
    note:null,
    part:false,
  }];

  // Matches preserved-history.json baseline both before (A body present) and after (A body purged).
  assert.deepEqual(buildRepeatProgressTimeline(repB,[repA,repB],[occA],today),expected);
  assert.deepEqual(buildRepeatProgressTimeline(repB,[repB],[occA],today),expected);
  assert.equal(resolveRepeatOccurrence([repA,repB],[occA],repB,'2026-09-29',today).occurrence,occA);
  assert.equal(resolveRepeatOccurrence([repB],[occA],repB,'2026-09-29',today).occurrence,occA);

  // Multi-hop lineage A(purged) -> B -> C still finds A's occurrence.
  const repC=series({freq:'weekdays'},'2026-10-15',{
    id:'repeat-00000000-0000-4000-9000-000000000003',
    prev_repeat_id:repB.id,
    title:'물 마시기',
    goal:{target:3,unit:'회'},
  });
  assert.deepEqual(buildRepeatProgressTimeline(repC,[repB,repC],[occA],today),expected);
  assert.equal(resolveRepeatOccurrence([repB,repC],[occA],repC,'2026-09-29',today).occurrence,occA);

  // When both purged A and live B have records on the same day, ranking rule applies:
  // unsent local (seq: 0) -> server seq -> updated_at -> split depth (B > purged A).
  const occBHigherSeq=touched(repB,'2026-09-29',{status:'open',percent:67,amount:2,seq:860,done_kind:null,updated_at:'2026-09-29T01:58:00Z'});
  assert.equal(resolveRepeatOccurrence([repB],[occA,occBHigherSeq],repB,'2026-09-29',today).occurrence,occBHigherSeq);
  assert.equal(buildRepeatProgressTimeline(repB,[repB],[occA,occBHigherSeq],today)[0].valueLabel,'2/3회');

  const occAUnsent={...occA,seq:0,amount:1,percent:33,status:'open' as const,done_kind:null,updated_at:'2026-09-29T01:00:00Z'};
  assert.equal(resolveRepeatOccurrence([repB],[occAUnsent,occBHigherSeq],repB,'2026-09-29',today).occurrence,occAUnsent);
  assert.equal(buildRepeatProgressTimeline(repB,[repB],[occAUnsent,occBHigherSeq],today)[0].valueLabel,'1/3회');

  const occBSameSeqLater={...occBHigherSeq,seq:852,amount:2,percent:67,updated_at:'2026-09-29T02:00:00Z'};
  assert.equal(resolveRepeatOccurrence([repB],[occA,occBSameSeqLater],repB,'2026-09-29',today).occurrence,occBSameSeqLater);
  assert.equal(buildRepeatProgressTimeline(repB,[repB],[occA,occBSameSeqLater],today)[0].valueLabel,'2/3회');

  const occBSameSeqSameTime={...occBHigherSeq,seq:852,amount:2,percent:67,updated_at:'2026-09-29T01:57:00Z'};
  assert.equal(resolveRepeatOccurrence([repB],[occA,occBSameSeqSameTime],repB,'2026-09-29',today).occurrence,occBSameSeqSameTime);
  assert.equal(buildRepeatProgressTimeline(repB,[repB],[occA,occBSameSeqSameTime],today)[0].valueLabel,'2/3회');
});
