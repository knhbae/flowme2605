import { addDays } from '../compute/dates';

export type CalendarEvent = {
  uid: string; title: string; description?: string; day: string; time: string | null;
  lastDay?: string; durationMinutes?: number; updated: string; seq: number; rule?: string; localSeries?: boolean;
  extraDays?: string[]; excludedDays?: string[]; original?: {day:string;time:string|null};
  alarm?: string; label?: string; url?: string;
};
const bytes = new TextEncoder();
const compact = (date:string) => date.replaceAll('-', '');
const clock = (time:string) => (time.slice(0,8).length === 5 ? time.slice(0,5)+':00' : time.slice(0,8));
export const stamp = (date:string) => new Date(date).toISOString().slice(0,19).replace(/[-:]/g,'')+'Z';
export const utcTime = (day:string,time:string) => stamp(day+'T'+clock(time)+'+09:00');
export const dateValue = (day:string,time:string|null,local:boolean) => time
  ? local ? compact(day)+'T'+clock(time).replaceAll(':','') : utcTime(day,time) : compact(day);
function dateParam(time:string|null,local:boolean) {
  return time ? local ? ';TZID=Asia/Seoul' : '' : ';VALUE=DATE';
}
// Identifier components cannot introduce another property or collide with a UID separator.
export const uidPart = (id:string) => encodeURIComponent(id).replaceAll('-','%2D');
const escapeText = (value:string) => value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'')
  .replaceAll('\\','\\\\').replace(/\r\n|\r|\n/g,'\\n').replaceAll(',','\\,').replaceAll(';','\\;');

function fold(line:string) {
  if(bytes.encode(line).length<=75)return line;
  const parts:string[]=[];let part='',length=0;
  for(const char of line){
    const width=bytes.encode(char).length;
    if(length+width>75){parts.push(part);part=' ';length=1;}
    part+=char;length+=width;
  }
  parts.push(part);return parts.join('\r\n');
}

function icsDuration(minutes:number) {
  const h=Math.floor(minutes/60), m=minutes%60;
  return 'PT'+(h?h+'H':'')+(m?m+'M':'');
}
function eventLines(e:CalendarEvent) {
  const local=!!e.localSeries, param=dateParam(e.time,local);
  const lines=['BEGIN:VEVENT','UID:'+e.uid,'SEQUENCE:'+Math.min(2147483647,Math.max(0,e.seq)),'DTSTAMP:'+stamp(e.updated)];
  if(e.original)lines.push('RECURRENCE-ID'+dateParam(e.original.time,local)+':'+dateValue(e.original.day,e.original.time,local));
  lines.push('DTSTART'+param+':'+dateValue(e.day,e.time,local));
  if(!e.time){
    const last=e.lastDay??e.day;
    if(last<'9999-12-31')lines.push('DTEND;VALUE=DATE:'+compact(addDays(last,1)));
    else lines.push('DURATION:P'+(Math.round((Date.parse(last)-Date.parse(e.day))/86400000)+1)+'D');
  } else if(e.durationMinutes && e.durationMinutes>0 && Number.isSafeInteger(e.durationMinutes)){
    lines.push('DURATION:'+icsDuration(e.durationMinutes));
  }
  if(e.rule)lines.push('RRULE:'+e.rule);
  for(const [name,days] of [['RDATE',e.extraDays],['EXDATE',e.excludedDays]] as const){
    if(days?.length)lines.push(name+param+':'+days.map(d=>dateValue(d,e.time,local)).join(','));
  }
  lines.push('SUMMARY:'+escapeText(e.title));
  if(e.description)lines.push('DESCRIPTION:'+escapeText(e.description));
  if(e.url && /^https?:\/\/[^\s\x00-\x1f\x7f]+$/.test(e.url))lines.push('URL:'+e.url);
  if(e.alarm)lines.push('BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:'+escapeText(e.title),e.alarm,'END:VALARM');
  lines.push('END:VEVENT');return lines;
}

export function calendarFile(events:CalendarEvent[],omittedUndated:number,periodGroups:number) {
  events.sort((a,b)=>a.day.localeCompare(b.day)||(a.time??'').localeCompare(b.time??'')||a.uid.localeCompare(b.uid)||Number(!!a.original)-Number(!!b.original));
  const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//FlowMe//Task Calendar//KO','CALSCALE:GREGORIAN','X-WR-CALNAME:FlowMe'];
  if(events.some(e=>e.localSeries&&(e.time||e.original?.time))){
    lines.push('BEGIN:VTIMEZONE','TZID:Asia/Seoul','BEGIN:STANDARD','DTSTART:19881009T030000','TZOFFSETFROM:+1000',
      'TZOFFSETTO:+0900','TZNAME:KST','END:STANDARD','END:VTIMEZONE');
  }
  for(const event of events)lines.push(...eventLines(event));
  lines.push('END:VCALENDAR');
  const preview=events.filter(e=>!e.original).map(e=>({title:e.title,when:e.label??(e.day+
    (e.time?' '+e.time.slice(0,5):e.lastDay && e.lastDay!==e.day?' ~ '+e.lastDay:' 하루 종일'))}));
  return {text:lines.map(fold).join('\r\n')+'\r\n',eventCount:preview.length,omittedUndated,periodGroups,preview};
}
