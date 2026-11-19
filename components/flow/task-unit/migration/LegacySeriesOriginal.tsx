import type { PersonalSeriesOwner } from '../../../../lib/flow/integrated-poc/personal-authoring';
import type { MigrationArchive } from '../../../../lib/flow/task-unit/migration/session';
import type { Review } from '../../../../lib/flow/task-unit/migration/types';
import { downloadText } from './client';

export function LegacySeriesOriginal({row,documents}:{row:Review;documents:MigrationArchive['documents']}){
  // The raw download remains available even if a later client cannot read the saved format.
  let title='',schedule='';
  try {
    const series=JSON.parse(row.raw) as PersonalSeriesOwner;
    const source=series.source;
    if(source.kind==='task'){
      const node=source.version.nodes.find(n=>n.kind==='action'&&n.taskId===source.taskId);
      if(node?.kind==='action')title=node.title;
    }else title=documents.find(d=>d.id===source.flowId)?.title??'';
    const rule=series.ruleVersions.find(v=>v.id===series.currentRuleVersionId)?.rule;
    if(rule)schedule=[rule.startDate+' 시작',rule.kind==='daily'?'매일':'매주 '+rule.weekdays.map(day=>'일월화수목금토'[day]).join('·'),
      rule.end.kind==='count'?rule.end.count+'회':rule.end.date+'까지',series.stopped?'중지됨':''].filter(Boolean).join(' · ');
  }catch{/* An unreadable summary must never hide its original. */}
  return <details><summary>예전 반복 일정 {row.line_index+1}{title?' · '+title:''}</summary>
    {schedule&&<p>{schedule}</p>}
    <button type="button" onClick={()=>downloadText('FlowMe-예전-반복-'+(row.line_index+1)+'.json',row.raw,'application/json')}>반복 원본 내려받기</button>
  </details>;
}
