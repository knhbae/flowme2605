import { periodEnd } from '../compute/dates';
import { isEventRow } from '../model/event-read';
import { buildTaskBlocks, type TuTaskLine } from '../compute/today-window';
import { groupTitle } from '../compute/workspace';
import { compareOrder } from '../model/sort-key';
import type { TuOccurrence, TuRepeat, TuTask, TuUnit } from '../model/types';
import { nextOccurrence, ruleLabel } from '../repeat/engine';
import { repeatHistory } from '../repeat/projection';
import { isMigratedRepeatSource } from '../repeat/source';
import type { TuExportSource } from './types';
import { progressNoteLine, progressNotesForText } from './progress-notes';
import { hasLinksKey, linkExportLine, readLinks } from '../model/task-links';
import { isItemMemo, readItemMemos } from '../model/item-memo';
import { type TuTimeBlock } from '../model/time-blocks';
import { blockExportLine } from '../model/time-block-ops';

function writeMemo(lines:string[], prefix:string, value:string|null) {
  if (value !== null && value !== '') for (const part of value.split(/\r\n|\r|\n/)) lines.push(prefix+'- 메모: '+part);
}

function taskLines(task:TuTask, depth:number, blocks:readonly TuTimeBlock[] = []) {
  const pad = '  '.repeat(depth), attr = pad+'  ';
  const mark = task.status==='done' ? 'x' : task.status==='skipped' ? '안 함' : task.percent ? task.percent+'%' : ' ';
  // 일정 줄 2a: an 일정 has no check box (another app would read one as a task).
  const lines = [isEventRow(task) ? pad+'- 일정 '+task.title : pad+'- ['+mark+'] '+task.title];
  if (depth && task.parent_id && task.do_unit!=='none' && task.do_date) {
    lines.push(attr+'- 날짜: '+(task.do_unit==='day'?task.do_date:groupTitle(task.do_unit,task.do_date)));
  }
  if (task.do_time) lines.push(attr+'- 시간: '+task.do_time.slice(0,5));
  const split = blockExportLine(blocks);
  if (split) lines.push(attr+'- '+split);
  if (task.due_date) lines.push(attr+'- 마감: '+task.due_date);
  if (task.wait_since) lines.push(attr+'- 기다림: '+task.wait_since);
  writeMemo(lines,attr,task.memo);
  for (const link of readLinks(task.own_values)) lines.push(attr+'- '+linkExportLine(link));
  return lines;
}

function heading(unit:TuUnit,date:string|null) {
  if (!date || unit==='none') return '[미정]';
  if (unit==='week') return '['+date+' ~ '+periodEnd(unit,date)+' 안에]';
  return '['+(unit==='day'?date:groupTitle(unit,date))+']';
}

function writeRepeat(repeat:TuRepeat, folderNames:Map<string,string>, occurrences:readonly TuOccurrence[]=[]) {
  const lines=['- [ ] '+repeat.title+' @'+ruleLabel(repeat.rule)];
  if (repeat.folder_id && folderNames.has(repeat.folder_id)) lines.push('  - 폴더: /'+folderNames.get(repeat.folder_id));
  if (repeat.time) lines.push('  - 시간: '+repeat.time.slice(0,5));
  lines.push('  - 시작: '+repeat.start_date);
  if (repeat.ends.kind==='until') lines.push('  - 종료: '+repeat.ends.date);
  if (repeat.ends.kind==='count') lines.push('  - 종료: '+repeat.ends.count+'회');
  if (repeat.stopped_on) lines.push('  - 멈춘 날: '+repeat.stopped_on);
  writeMemo(lines,'  ',repeat.memo);
  for (const link of readLinks(repeat.own_values)) lines.push('  - '+linkExportLine(link));
  // A day with links of its own (이번만): "- 2026-12-05 링크: …", or "- 2026-12-05 링크: 없음" for an empty override.
  for (const occ of occurrences) {
    if (occ.deleted_at || occ.repeat_id!==repeat.id || !hasLinksKey(occ.ext?.own_values)) continue;
    const own=readLinks(occ.ext.own_values);
    if (!own.length) lines.push('  - '+occ.day+' 링크: 없음');
    for (const link of own) lines.push('  - '+occ.day+' '+linkExportLine(link));
  }
  for (const check of repeat.checklist) {
    lines.push('  - [ ] '+check.title);
    // 하위 항목 메모: "메모: …" for every round, "- 2026-12-05 메모: …" for a day's own (one line each, breaks as " / ").
    if (isItemMemo(check.memo)) lines.push('    - 메모: '+check.memo.replace(/\r?\n/g,' / '));
    for (const occ of occurrences) {
      if (occ.deleted_at || occ.repeat_id!==repeat.id) continue;
      const once=readItemMemos(occ.ext?.own_values)[check.id];
      if (once) lines.push('    - '+occ.day+' 메모: '+once.replace(/\r?\n/g,' / '));
    }
  }
  return lines;
}

export function buildTaskText({rows,today,scope}:TuExportSource):{text:string;taskCount:number} {
  const [y,m,d]=today.split('-').map(Number);
  const out=['FlowMe 할 일 · '+y+'년 '+m+'월 '+d+'일 내보냄'];
  const folderMatches=(id:string|null)=>scope.kind!=='folder'||scope.folderId===id;
  const dateMatches=(start:string|null,end=start)=>scope.kind!=='range'||!!start&&!!end&&start<=scope.to&&end>=scope.from;
  const folders=new Map(rows.folders.filter(f=>!f.deleted_at).map(f=>[f.id,f.title]));
  const blocksOf=new Map<string,TuTimeBlock[]>();
  for (const b of rows.timeBlocks??[]) if (!b.deleted_at && b.target_type==='task') blocksOf.set(b.target_id,[...(blocksOf.get(b.target_id)??[]),b]);
  const blocks=buildTaskBlocks(rows.tasks.filter(t=>!isMigratedRepeatSource(t)),rows.folders);
  const ordered=Array.from(blocks.values()).sort((a,b)=>(a.date??'9999-99-99').localeCompare(b.date??'9999-99-99','en')||
    String(a.unit).localeCompare(String(b.unit),'en'));
  let taskCount=0;
  for (const block of ordered) {
    const unit=block.unit??'none', lines:string[]=[];
    function group(tasks:TuTaskLine[],folderId:string|null) {
      if (!folderMatches(folderId)) return;
      let include=false, wroteFolder=false;
      for(const {task,depth} of tasks) {
        if (depth===0) include=dateMatches(block.date,periodEnd(unit,block.date)) || (!block.date && dateMatches(task.due_date));
        if (!include) continue;
        if (folderId && !wroteFolder) { lines.push('- /'+folders.get(folderId)); wroteFolder=true; }
        lines.push(...taskLines(task,depth+(folderId?1:0),blocksOf.get(task.id))); taskCount++;
      }
    }
    group(block.unfiled,null);
    for (const folder of block.folders) group(folder.lines,folder.folder.id);
    if (lines.length) {
      out.push('',heading(unit,block.date));
      for (const line of lines) out.push(line);
    }
  }
  const memos=(rows.dayMemos??[]).filter(m=>!m.deleted_at&&folderMatches(m.folder_id)&&dateMatches(m.day))
    .sort((a,b)=>(a.day??'').localeCompare(b.day??'')||compareOrder(a,b));
  for (const memo of memos) {
    out.push('',heading(memo.day?'day':'none',memo.day));
    if (memo.folder_id && folders.has(memo.folder_id)) out.push('- /'+folders.get(memo.folder_id));
    writeMemo(out,memo.folder_id?'  ':'',memo.body);
  }
  const repeats=rows.repeats??[], history=repeatHistory(repeats,rows.occurrences??[],today);
  const rules=repeats.filter(repeat=>{
    if (repeat.deleted_at || !folderMatches(repeat.folder_id)) return false;
    if (scope.kind!=='range') return true;
    const day=nextOccurrence(history.schedule(repeat),scope.from);
    return !!day && day<=scope.to;
  }).sort((a,b)=>a.start_date.localeCompare(b.start_date)||a.id.localeCompare(b.id));
  if (rules.length) out.push('','[반복]');
  const occurrences=[...(rows.occurrences??[])].sort((a,b)=>a.day.localeCompare(b.day));
  for (const repeat of rules) { out.push(...writeRepeat(repeat,folders,occurrences)); taskCount++; }
  const notes=progressNotesForText(rows,scope);
  if (notes.length) {
    out.push('','[진행 메모]');
    for (const note of notes) out.push(progressNoteLine(note));
  }
  return {text:out.join('\n')+'\n',taskCount};
}
