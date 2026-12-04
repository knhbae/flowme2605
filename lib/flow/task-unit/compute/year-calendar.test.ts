import test from 'node:test';
import assert from 'node:assert/strict';
import {yearCalendar} from './year-calendar';
import type {TuTask} from '../model/types';
const row=(title:string,do_unit:TuTask['do_unit'],do_date:string|null,extra:Partial<TuTask>={}):TuTask=>({
  id:title,title,do_unit,do_date,folder_id:'f',parent_id:null,deleted_at:null,status:'open',...extra} as TuTask);
test('year has twelve months; dates, periods, own-dated subtasks and the latest missed occurrence count (Rule A)',()=>{
  const results=yearCalendar('2028',[row('하루','day','2028-02-29'),row('같은 날','day','2028-02-29'),row('달','month','2028-02-01'),
    row('주','week','2028-02-14'),row('연간','year','2028-01-01'),row('끝','day','2028-02-10',{status:'done'}),
    row('하위','day','2028-02-11',{parent_id:'하루'}),row('하위없음','none',null,{parent_id:'하루'}),row('다른 폴더','day','2028-02-12',{folder_id:'g'}),
    row('없음','none',null)],'f',[{day:'2028-02-27',folderId:'f'},{day:'2027-12-31',folderId:'f'}]);
  assert.equal(results.length,12);assert.equal(results[0].open,0);assert.equal(results[1].open,6);
  assert.deepEqual([...results[1].days].sort(),['2028-02-11','2028-02-27','2028-02-29']);assert.deepEqual(results[1].period,['달']);
});
