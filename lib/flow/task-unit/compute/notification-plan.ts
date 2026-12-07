import { addDays, periodEnd, weekday } from './dates';
import { liveParentAndRoot, ownDated, subtaskTail } from './subtask-own';
import { readOngoing } from '../model/ongoing-read';
import { allTaskSlots, type TuTimeBlock } from '../model/time-blocks';
import type { TuJson, TuTask } from '../model/types';

export const notificationDefaults = {
  morning:true, morningTime:'08:00', timed:true, leadMinutes:10,
  evening:true, eveningTime:'20:00', quiet:true, quietFrom:'22:00', quietTo:'07:00',
};
export type NotificationPreferences = typeof notificationDefaults;
export type NoticeRow = Pick<TuTask,'id'|'title'|'parent_id'|'status'|'do_unit'|'do_date'|'do_time'|'due_date'|'notify_off'|'deleted_at'>;
export type NoticePreview = {kind:'morning'|'timed'|'evening'; time:string; text:string; targetDay:string; taskId?:string};

function validTime(value:unknown):value is string {
  return typeof value==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}
export function notificationPreferences(raw:TuJson | undefined):NotificationPreferences {
  const defaults={...notificationDefaults};
  if(!raw || typeof raw!=='object' || Array.isArray(raw))return defaults;
  for(const key of ['morning','timed','evening','quiet'] as const)if(typeof raw[key]==='boolean')defaults[key]=raw[key];
  for(const key of ['morningTime','eveningTime','quietFrom','quietTo'] as const)if(validTime(raw[key]))defaults[key]=raw[key];
  if(Number.isInteger(raw.leadMinutes) && typeof raw.leadMinutes==='number' && raw.leadMinutes>=0 && raw.leadMinutes<=1440)defaults.leadMinutes=raw.leadMinutes;
  return defaults;
}
export function inQuietHours(time:string, prefs:NotificationPreferences) {
  if(!prefs.quiet)return false;
  const {quietFrom:start,quietTo:end}=prefs;
  if(start===end)return true;
  return start<end ? start<=time && time<end : time>=start || time<end;
}
function minuteClock(minutes:number) {
  const m=((minutes%1440)+1440)%1440;
  return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
}
/**
 * Calculate local calendar times only. There is no delivery or permission request.
 * B 1단계 (mockup B ③ '18:50 · 19:00 초안 (2/2)'): a time block today (or just after midnight) gets a timed notice too, with
 * the whole task's number. App plan only: the alarm SQL does not read blocks yet (2단계), nor does the morning count.
 */
export function notificationPlan(day:string, rows:readonly NoticeRow[], overdueCount:number, prefs:NotificationPreferences,
  blocks:readonly TuTimeBlock[]=[]):NoticePreview[] {
  const next=addDays(day,1), notices:NoticePreview[]=[];
  const byId=new Map(rows.map(r=>[r.id,r]));
  let todayCount=0, due=0, week=0, month=0, tomorrowDue=0, tomorrowPeriod=0;
  for(const row of rows){
    if(row.deleted_at || row.status!=='open')continue;
    if(row.parent_id){
      // Rule A (12/4): live own-dated timed subtasks get timed reminders; subtasks with a due_date count toward due summaries.
      const anc=liveParentAndRoot(byId,row);
      if(!anc)continue;
      if(row.due_date===day)due++;
      if(row.due_date===next)tomorrowDue++;
      if(!ownDated(row) || !prefs.timed || row.notify_off || row.do_unit!=='day' || !row.do_time || (row.do_date!==day && row.do_date!==next))continue;
      const hhmm=row.do_time.slice(0,5); if(!validTime(hhmm))continue;
      const [h,m]=hhmm.split(':').map(Number);
      const offset=h*60+m-prefs.leadMinutes+(row.do_date===next?1440:0);
      if(offset<0 || offset>=1440)continue;
      const time=minuteClock(offset);
      if(!inQuietHours(time,prefs))notices.push({kind:'timed',time,text:hhmm+' '+row.title+' · '+subtaskTail(anc.parent.title),targetDay:row.do_date,taskId:row.id});
      continue;
    }
    if(row.do_unit==='day' && row.do_date===day)todayCount++;
    if(row.due_date===day)due++;
    if(row.do_date===day && row.do_unit==='week')week++;
    if(row.do_date===day && row.do_unit==='month')month++;
    if(row.due_date===next)tomorrowDue++;
    if((row.do_unit==='week' || row.do_unit==='month') && periodEnd(row.do_unit,row.do_date)===next)tomorrowPeriod++;
    if(!prefs.timed || row.notify_off || row.do_unit!=='day' || !row.do_time || (row.do_date!==day && row.do_date!==next))continue;
    const hhmm=row.do_time.slice(0,5); if(!validTime(hhmm))continue;
    const [h,m]=hhmm.split(':').map(Number);
    const offset=h*60+m-prefs.leadMinutes+(row.do_date===next?1440:0);
    if(offset<0 || offset>=1440)continue;
    const time=minuteClock(offset);
    if(!inQuietHours(time,prefs))notices.push({kind:'timed',time,text:hhmm+' '+row.title,targetDay:row.do_date,taskId:row.id});
  }
  if(prefs.timed)for(const b of blocks){
    if(b.deleted_at || b.target_type!=='task' || (b.day!==day && b.day!==next))continue;
    const row=byId.get(b.target_id);
    if(!row || row.deleted_at || row.status!=='open' || row.notify_off)continue;
    const anc=row.parent_id?liveParentAndRoot(byId,row):null;
    if(row.parent_id && !anc)continue;
    const offset=b.start_min-prefs.leadMinutes+(b.day===next?1440:0);
    if(offset<0 || offset>=1440)continue;
    const time=minuteClock(offset);
    if(inQuietHours(time,prefs))continue;
    // A 하는 중 numbers its blocks by day (the timetable's rule), so no '(n/m)' here.
    const ongoing='ext' in row && !row.parent_id && readOngoing((row as Partial<TuTask>).ext ?? {});
    const slot=ongoing?undefined:allTaskSlots(row,blocks).find(s=>s.blockId===b.id);
    const part=slot && slot.total>1?` (${slot.index}/${slot.total})`:'';
    notices.push({kind:'timed',time,text:minuteClock(b.start_min)+' '+row.title+part+(anc?' · '+subtaskTail(anc.parent.title):''),targetDay:b.day,taskId:row.id});
  }
  if(prefs.morning && (todayCount||due||overdueCount||week||month) && !inQuietHours(prefs.morningTime,prefs)){
    const parts=['오늘 할 일 '+todayCount+'개','오늘 마감 '+due+'개','밀린 일 '+overdueCount+'개'];
    if(weekday(day)===1 && week)parts.push('이번 주 안에 '+week+'개');
    if(day.endsWith('-01') && month)parts.push('이번 달 안에 '+month+'개');
    notices.push({kind:'morning',time:prefs.morningTime,text:parts.join(' · '),targetDay:day});
  }
  if(prefs.evening && (tomorrowDue||tomorrowPeriod) && !inQuietHours(prefs.eveningTime,prefs)){
    const parts=[];
    if(tomorrowDue)parts.push('내일 마감 '+tomorrowDue+'개');
    if(tomorrowPeriod)parts.push('내일 끝나는 기간 할 일 '+tomorrowPeriod+'개');
    notices.push({kind:'evening',time:prefs.eveningTime,text:parts.join(' · '),targetDay:next});
  }
  return notices.sort((a,b)=>a.time.localeCompare(b.time)||a.kind.localeCompare(b.kind)||(a.taskId??'').localeCompare(b.taskId??''));
}
