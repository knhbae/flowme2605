import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, daysBetween, endOfMonth, isTuDate, localToday, periodEnd, startOfWeek, weekday } from './dates';
import { buildTodayWindow, extendWindow, todayWindow } from './today-window';
import { decide } from '../model/conflict';
import { newFolderId, newTaskId } from '../model/ids';
import type { TuTask } from '../model/types';

test('U-21/22 calendar arithmetic and period ends are independent of host timezone', () => {
  const tz = process.env.TZ;
  try {
    for (const zone of ['America/Los_Angeles','Asia/Seoul','Pacific/Kiritimati']) {
      process.env.TZ = zone;
      assert.equal(addDays('2028-02-28',1),'2028-02-29');
      assert.equal(addDays('2028-02-29',1),'2028-03-01');
      assert.equal(addDays('2026-12-31',1),'2027-01-01');
      assert.equal(endOfMonth('2026-02-11'),'2026-02-28');
      assert.equal(startOfWeek('2026-11-22'),'2026-11-16');
      assert.equal(weekday('2026-11-16'),1);
      assert.equal(daysBetween('2026-03-07','2026-03-09'),2);
      assert.equal(periodEnd('day','2026-11-18'),'2026-11-18');
      assert.equal(periodEnd('week','2026-11-16'),'2026-11-22');
      assert.equal(periodEnd('month','2028-02-01'),'2028-02-29');
      assert.equal(periodEnd('year','2028-01-01'),'2028-12-31');
      assert.equal(periodEnd('none',null),null);
      assert.ok(!isTuDate('2026-02-29') && !isTuDate('0000-01-01'));
      assert.equal(localToday(new Date(2026,10,18,12)),'2026-11-18');
    }
  } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
});
test('U-23 date blocks, folder order, subtrees, tombstones, undated and expansion', () => {
  const d = '2026-11-18';
  const root = decide(null,{kind:'task.put',id:newTaskId(),opId:'put',at:0,
    row:{title:'합성',do_unit:'day',do_date:d,sort_key:'A'}},'dev',0,null).row!;
  const folder = decide(null,{kind:'folder.put',id:newFolderId(),opId:'folder',at:0,row:{title:'합성 폴더',sort_key:'Z'}},'dev',0,null).folder!;
  const f2 = {...folder,id:'second',sort_key:'A'};
  const rows: TuTask[] = [
    {...root,id:'z'}, {...root,id:'a'}, {...root,id:'ch',parent_id:'a',do_unit:'none',do_date:null},
    {...root,id:'trash',deleted_at:'2026-11-18T00:00:00Z'}, {...root,id:'hidden',parent_id:'trash'},
    {...root,id:'grandhidden',parent_id:'hidden'}, {...root,id:'unknownparent',parent_id:'orphan'},
    {...root,id:'f1task',folder_id:folder.id}, {...root,id:'f2task',folder_id:f2.id},
    {...root,id:'undated',do_unit:'none',do_date:null},
  ];
  const range = todayWindow(d);
  assert.deepEqual(range,{from:'2026-11-04',to:'2026-12-16'});
  assert.equal(extendWindow(range,'before').from,'2026-10-21'); assert.equal(extendWindow(range,'after').to,'2026-12-30');
  const {days,undated} = buildTodayWindow(rows,[folder,f2],range);
  assert.equal(days.length,43);
  const today = days.find(b=>b.date===d)!;
  assert.deepEqual(today.unfiled.map(l=>[l.task.id,l.depth]),[['a',0],['ch',1],['z',0]]);
  assert.deepEqual(today.folders.map(f=>[f.folder.id,f.lines[0].task.id]),[[f2.id,'f2task'],[folder.id,'f1task']]);
  assert.deepEqual(undated.unfiled.map(l=>l.task.id),['undated']);
});
