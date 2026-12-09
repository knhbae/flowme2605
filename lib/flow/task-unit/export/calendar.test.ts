import test from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../model/conflict';
import { newFolderId, newTaskId } from '../model/ids';
import { notificationDefaults } from '../compute/notification-plan';
import type { TuOccurrence, TuRepeat, TuRepeatRule, TuTask } from '../model/types';
import { buildCalendar, buildPublicCalendar } from './calendar';
import type { TuExportSource } from './types';

const today='2028-02-29',updated=today+'T12:34:56Z';
const base=decide(null,{id:newTaskId(),kind:'task.put',opId:'put',at:0,row:{title:'개인',do_unit:'day',do_date:today,sort_key:'a'}},'test',1,null).row!;
const folder={...decide(null,{id:newFolderId(),kind:'folder.put',opId:'folder',at:0,row:{title:'이사 준비',sort_key:'a'}},'test',1,null).folder!,id:'folder-a'};
const task=(id:string,patch:Partial<TuTask>={}):TuTask=>({...base,id,title:id,updated_at:updated,...patch});
const repeat=(id:string,rule:TuRepeatRule,patch:Partial<TuRepeat>={}):TuRepeat=>({id,title:id,rule,start_date:'2027-12-29',
  ends:{kind:'none'},seq:1,created_at:updated,updated_at:updated,deleted_at:null,delete_batch:null,prev_repeat_id:null,stopped_on:null,
  folder_id:null,ext:{},groups:{},origin:null,memo:null,time:null,notify_off:false,checklist:[],...patch});
const occ=(id:string,day:string,patch:Partial<TuOccurrence>={}):TuOccurrence=>({repeat_id:id,day,status:'open',percent:0,time:null,
  title_snapshot:id,deleted_at:null,created_at:updated,updated_at:updated,seq:4,at_ms:0,device_id:'local',done_on:null,
  done_item_ids:[],detached_task_id:null,memo:null,ext:{},...patch});
const source=(tasks:TuTask[]=[],repeats:TuRepeat[]=[],occurrences:TuOccurrence[]=[]):TuExportSource=>
  ({rows:{tasks,folders:[folder],dayRecords:[],repeats,occurrences},today,scope:{kind:'all'}});
const unfolded=(text:string)=>text.replaceAll('\r\n ','');
const entries=(text:string)=>unfolded(text).split('BEGIN:VEVENT\r\n').slice(1).map(s=>s.split('END:VEVENT\r\n')[0]);
const prop=(event:string,key:string)=>event.split('\r\n').find(line=>line.startsWith(key+':'))?.slice(key.length+1);
const byUid=(text:string)=>new Map(entries(text).map(e=>[prop(e,'UID'),e]));

test('E-03 Seoul midnight, all-day exclusive end, separate due-only, hidden and undated rows',()=>{
  const s=source([task('timed',{do_date:'2028-01-01',do_time:'00:10:36.123',memo:'개인 메모',due_date:today}),
    task('day'),task('only-due',{do_unit:'none',do_date:null,due_date:today}),task('undated',{do_unit:'none',do_date:null}),
    task('gone',{deleted_at:updated}),task('shadow',{repeat_from:{migration_series:'shadow'}}),task('child',{parent_id:'timed'})]);
  const result=buildCalendar(s),events=byUid(result.text);
  assert.equal(result.eventCount,4);assert.equal(result.omittedUndated,1);
  const event=events.get('flowme-task-timed@flowme')!;
  assert.equal(prop(event,'DTSTART'),'20271231T151036Z');assert.equal(prop(event,'TRIGGER'),undefined);
  const audible=byUid(buildCalendar({...s,notifications:{...notificationDefaults,quiet:false,leadMinutes:20}}).text);
  assert.equal(prop(audible.get('flowme-task-timed@flowme')!,'TRIGGER'),'-PT20M');
  assert.equal(prop(event,'DTSTAMP'),'20280229T123456Z');assert.match(event,/개인 메모\\n- child/);
  assert.equal(prop(events.get('flowme-task-day@flowme')!,'DTEND;VALUE=DATE'),'20280301');
  assert.equal(prop(events.get('flowme-due-only-due@flowme')!,'TRIGGER;VALUE=DATE-TIME'),'20280228T110000Z');
  assert.equal(prop(events.get('flowme-due-timed@flowme')!,'SUMMARY'),'마감: timed');
  assert.deepEqual(buildCalendar(s),result);
  s.rows.tasks[0]={...s.rows.tasks[0],title:'새 이름',seq:12,do_date:'2028-01-02'};
  const changed=byUid(buildCalendar(s).text).get('flowme-task-timed@flowme')!;
  assert.equal(prop(changed,'SEQUENCE'),'12');assert.equal(prop(changed,'SUMMARY'),'새 이름');
});

test('E-03 a week crossing New Year and a leap month each cover their whole period, filtered by overlap and folder',()=>{
  const s=source([task('a',{do_unit:'week',do_date:'2029-12-31',folder_id:folder.id}),task('b',{do_unit:'week',do_date:'2029-12-31',folder_id:folder.id}),
    task('c',{do_unit:'week',do_date:'2029-12-31'}),task('feb',{do_unit:'month',do_date:'2028-02-01',folder_id:folder.id})]);
  const all=buildCalendar(s),events=byUid(all.text);
  assert.equal(all.periodGroups,3);assert.equal(all.eventCount,3);
  const week=events.get('flowme-span-folder-a-w-2029-12-31@flowme')!;
  assert.equal(prop(week,'DTEND;VALUE=DATE'),'20300107');assert.equal(prop(week,'SUMMARY'),'이사 준비 · 이번 주 안에 할 일 2개');
  assert.equal(prop(week,'DESCRIPTION'),'- a\\n- b');
  const single=events.get('flowme-span-folder-a-m-2028-02-01@flowme')!;
  assert.equal(prop(single,'SUMMARY'),'feb');assert.equal(prop(single,'DTEND;VALUE=DATE'),'20280301');
  assert.equal(buildCalendar({...s,scope:{kind:'folder',folderId:null}}).eventCount,1);
  assert.equal(buildCalendar({...s,scope:{kind:'range',from:'2030-01-01',to:'2030-01-01'}}).eventCount,2);
  const omitted=buildCalendar(s,{omitPeriodGroups:true});assert.equal(omitted.periodGroups,3);assert.equal(omitted.eventCount,0);
});

test('E-03 recurring Seoul weekday starts, COUNT, inclusive UNTIL, skipped/detached and edited exceptions all have one logical ID',()=>{
  const r=repeat('s',{freq:'weekly',weekdays:[1,3]},{time:'00:15',ends:{kind:'count',count:6}});
  const s=source([], [r],[occ('s','2028-01-03',{status:'skipped'}),occ('s','2028-01-05',{time:'11:40',title_snapshot:'고친 제목'}),
    occ('s','2028-01-10',{status:'detached'})]);
  const out=buildCalendar(s),[master,exception]=entries(out.text);
  assert.equal(out.eventCount,1);assert.equal(prop(master,'RRULE'),'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6');
  assert.equal(prop(master,'DTSTART;TZID=Asia/Seoul'),'20271229T001500');assert.match(out.text,/BEGIN:VTIMEZONE/);
  assert.equal(prop(master,'EXDATE;TZID=Asia/Seoul'),'20280103T001500,20280110T001500');
  assert.equal(prop(exception,'RECURRENCE-ID;TZID=Asia/Seoul'),'20280105T001500');
  assert.equal(prop(exception,'DTSTART;TZID=Asia/Seoul'),'20280105T114000');assert.equal(prop(exception,'UID'),prop(master,'UID'));
  const interval=buildCalendar({...s,scope:{kind:'range',from:'2028-01-03',to:'2028-01-05'}});
  assert.match(interval.text,/BYDAY=MO,WE;COUNT=2/);
  const stopped=repeat('stop',{freq:'daily'},{time:'01:00',ends:{kind:'until',date:'2028-01-06'},stopped_on:'2028-01-04'});
  assert.match(buildCalendar(source([],[stopped])).text,/UNTIL=20280102T160000Z/);
});

test('E-03 monthly clamp, nth weekday, leap year and completed legacy intervals keep their actual rule boundaries',()=>{
  const fixed=repeat('fixed',{freq:'monthly',month_day:30},{start_date:'2028-01-30'});
  const nth=repeat('nth',{freq:'monthly',nth:{week:5,weekday:4}},{start_date:'2028-02-01'});
  const year=repeat('year',{freq:'yearly',month:2,month_day:29},{start_date:'2027-01-01'});
  const rolling=repeat('rolling',{freq:'monthly',interval:1,month_day:31},{start_date:'2027-12-31'});
  const done=occ('rolling','2027-12-31',{status:'done',done_on:'2028-01-02'});
  const events=byUid(buildCalendar(source([],[fixed,nth,year])).text);
  assert.equal(prop(events.get('flowme-repeat-fixed@flowme')!,'RRULE'),'FREQ=MONTHLY;BYMONTHDAY=30,-1;BYSETPOS=1');
  assert.equal(prop(events.get('flowme-repeat-nth@flowme')!,'RRULE'),'FREQ=MONTHLY;BYDAY=5TH');
  assert.equal(prop(events.get('flowme-repeat-year@flowme')!,'DTSTART;VALUE=DATE'),'20270228');
  const staged=entries(buildCalendar(source([],[rolling],[done])).text);
  const master=staged.find(e=>prop(e,'RRULE'))!;
  assert.equal(prop(master,'DTSTART;VALUE=DATE'),'20280202');assert.equal(prop(master,'RDATE;VALUE=DATE'),'20271231');
  assert.equal(prop(master,'RRULE'),'FREQ=MONTHLY;BYMONTHDAY=2');
  const rolled=byUid(buildCalendar(source([],[rolling])).text).get('flowme-repeat-rolling@flowme')!;
  assert.equal(prop(rolled,'DTSTART;VALUE=DATE'),'20290228');assert.match(prop(rolled,'RDATE;VALUE=DATE')! ,/20280229,20280329/);
});

test('E-03 CRLF folding preserves Korean, emoji, long spaces and escaped text; public rendering only takes publication fields',()=>{
  const title='한글📆'.repeat(40)+' '.repeat(153)+'\\,;',publicStep={id:'step',title,unit:'day' as const,date:today,
    description:'주의;\n한 줄, 다음',sourceUrl:'https://example.invalid/public',caution:'확인',memo:'개인 본문',origin:'숨은 기기',folder_id:'계정 폴더'};
  const input={flowId:'flow',anchor:today,steps:[publicStep]};
  const result=buildPublicCalendar(input),[event]=entries(result.text);
  assert(result.text.endsWith('\r\n'));assert(result.text.split('\r\n').every(line=>Buffer.byteLength(line)<=75));
  assert.equal(prop(event,'SUMMARY'),title.slice(0,-3)+'\\\\\\,\\;');
  assert.equal(prop(event,'UID'),'flowme-flow-flow-step-2028-02-29@flowme');
  assert.equal(prop(event,'DESCRIPTION'),'주의\\;\\n한 줄\\, 다음\\n확인\\nhttps://example.invalid/public');
  assert.doesNotMatch(result.text,/개인 본문|숨은 기기|계정 폴더/);assert.deepEqual(buildPublicCalendar(input),result);
});

test('E-03 one logical monthly period spans leap February when the range starts mid-month and its March exception lasts 31 days',()=>{
  const r=repeat('months',{freq:'monthly',period_only:true},{start_date:'2028-01-01',ends:{kind:'until',date:'2028-04-01'}});
  const out=buildCalendar({...source([],[r]),scope:{kind:'range',from:'2028-02-23',to:'2028-03-12'}});
  assert.equal(out.eventCount,1);
  const [master,march]=entries(out.text);
  assert.equal(prop(master,'DTSTART;VALUE=DATE'),'20280201');assert.equal(prop(master,'DTEND;VALUE=DATE'),'20280301');
  assert.equal(prop(march,'RECURRENCE-ID;VALUE=DATE'),'20280301');assert.equal(prop(march,'DTEND;VALUE=DATE'),'20280401');
});

test('E-03 deleted members, child edits, occurrence edits and split histories participate in replacement',()=>{
  const group=task('one',{do_unit:'week',do_date:'2028-02-28',seq:4}),removed=task('two',{deleted_at:updated,seq:9});
  const parent=task('parent',{seq:2}),child=task('child',{parent_id:'parent',seq:5});
  const previous=repeat('old',{freq:'daily'},{start_date:'2028-02-23',stopped_on:'2028-02-26'});
  const next=repeat('new',{freq:'daily'},{start_date:'2028-02-26',prev_repeat_id:'old'});
  const saved=occ('old','2028-02-26',{status:'done',seq:8,done_on:'2028-02-26'});
  const entriesById=byUid(buildCalendar(source([group,removed,parent,child],[previous,next],[saved])).text);
  assert.equal(prop(entriesById.get('flowme-span-none-w-2028-02-28@flowme')!,'SEQUENCE'),'9');
  assert.equal(prop(entriesById.get('flowme-task-parent@flowme')!,'SEQUENCE'),'5');
  assert.equal(prop(entriesById.get('flowme-repeat-new@flowme')!,'EXDATE;VALUE=DATE'),'20280226');
  assert.equal(prop(entriesById.get('flowme-repeat-old@flowme')!,'SEQUENCE'),'8');
});

test('일정 줄 2a (Codex FIX 16): a 여러 날 일정 exports its whole span (DTEND the day after its last day)',()=>{
  const events=byUid(buildCalendar(source([task('trip',{do_date:'2028-02-27',do_time:'09:00',ext:{event:{v:1,end:'2028-03-01'}}}),
    task('one',{do_date:'2028-02-27',ext:{event:{v:1}}})])).text);
  const trip=events.get('flowme-task-trip@flowme')!;
  assert.equal(prop(trip,'DTSTART;VALUE=DATE'),'20280227');
  assert.equal(prop(trip,'DTEND;VALUE=DATE'),'20280302');
  assert.equal(prop(events.get('flowme-task-one@flowme')!,'DTEND;VALUE=DATE'),'20280228');
});
