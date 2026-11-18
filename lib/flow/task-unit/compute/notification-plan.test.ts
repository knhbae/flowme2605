import test from 'node:test';
import assert from 'node:assert/strict';
import { inQuietHours,notificationDefaults as defaults,notificationPlan,notificationPreferences,type NoticeRow } from './notification-plan';

const day='2027-02-01'; // Monday, first day of the month
const task=(id:string,patch:Partial<NoticeRow>={}):NoticeRow=>({id,title:'합성 '+id,parent_id:null,deleted_at:null,status:'open',
  do_date:day,do_unit:'day',do_time:null,notify_off:false,due_date:null,...patch});
test('S3-N morning is one account summary, with week/month extras, no child or done counts',()=>{
  const rows=[task('one',{due_date:day}),task('two',{do_unit:'week'}),task('three',{do_unit:'month'}),
    task('four',{parent_id:'one'}),task('five',{status:'done'}),task('six',{deleted_at:day})];
  assert.deepEqual(notificationPlan(day,rows,2,defaults),[{kind:'morning',time:'08:00',targetDay:day,
    text:'오늘 할 일 1개 · 오늘 마감 1개 · 밀린 일 2개 · 이번 주 안에 1개 · 이번 달 안에 1개'}]);
  assert.deepEqual(notificationPlan(day,[],0,defaults),[]);
});
test('S3-N quiet hours wrap midnight, include start, exclude end and apply to summaries and reminders',()=>{
  for(const time of ['22:00','23:59','00:00','06:59'])assert.equal(inQuietHours(time,defaults),true);
  for(const time of ['07:00','21:59'])assert.equal(inQuietHours(time,defaults),false);
  const rows=[task('a',{do_time:'07:09'}),task('b',{do_time:'07:10:00'}),task('c',{do_time:'08:00',notify_off:true}),task('d',{do_time:'00:05',do_date:'2027-02-02'})];
  let notices=notificationPlan(day,rows,0,{...defaults,morningTime:'22:00'});
  assert.deepEqual(notices.map(x=>[x.taskId,x.time]),[['b','07:00']]);
  notices=notificationPlan(day,rows,0,{...defaults,quiet:false,morning:false});
  assert.deepEqual(notices.map(x=>x.time),['06:59','07:00','23:55']);assert.equal(notices.at(-1)!.targetDay,'2027-02-02');
});
test('S3-N one evening item combines tomorrow deadlines and period ends, timed reminders remain independent',()=>{
  const rows=[task('a',{do_date:'2027-02-27',do_time:'12:00'}),task('b',{do_date:'2027-02-27',do_time:'14:00'}),
    task('month',{do_date:day,do_unit:'month',due_date:'2027-02-28'})];
  const notices=notificationPlan('2027-02-27',rows,0,defaults);
  assert.equal(notices.filter(n=>n.kind==='timed').length,2);
  const summaries=notices.filter(n=>n.kind!=='timed');assert.equal(summaries.length,2);
  assert.equal(summaries[1].text,'내일 마감 1개 · 내일 끝나는 기간 할 일 1개');
  assert.deepEqual(notificationPlan('2027-02-27',rows,0,{...defaults,timed:false,morning:false,evening:false}),[]);
});
test('S3-N settings default by field and never accept invalid minute or clock values',()=>{
  assert.deepEqual(notificationPreferences(undefined),defaults);
  assert.deepEqual(notificationPreferences({quiet:false,morningTime:'24:00',leadMinutes:-1}),{...defaults,quiet:false});
  assert.equal(notificationPreferences({leadMinutes:0}).leadMinutes,0);
});
