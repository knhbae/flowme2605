import type { MigrationArchive } from '../../../../lib/flow/task-unit/migration/session';
import type { Review } from '../../../../lib/flow/task-unit/migration/types';
import { reasons } from './client';

const settings:Record<string,string>={
  'space.savedBindings':'예전 문서 연결','space.legacySnapshot':'예전 화면에 보관된 사본',
  'space.recurrencePlans':'예전 반복 일정','space.recurrenceExecution.entries':'예전 회차별 실행 기록',
  'space.copies':'가져온 Flow의 예전 설정','space.personalAuthoring.flows':'내가 만든 Flow의 예전 버전',
  'space.text.flows':'예전 Flow의 문서 정보'
};
export function preservedTitle(row:Review) {
  if(row.reason==='legacy-order-preserved')return '예전 실행 순서 · '+(row.line_id==='undated'?'날짜 미정':row.line_id);
  if(row.reason==='repeat-history-preserved')return '예전 반복 완료 기록';
  return settings[row.doc_id]??'예전 설정';
}
export function PreservedOriginal({row,documents}:{row:Review;documents:MigrationArchive['documents']}) {
  let days:string[]=[],items:string[]=[];
  try {
    if(row.reason==='repeat-history-preserved')days=JSON.parse(row.raw).days.filter((day:unknown)=>typeof day==='string');
    if(row.reason==='legacy-order-preserved')items=JSON.parse(row.raw).keys.map((key:string)=>{
      const [kind,docId,lineId]=JSON.parse(key);
      if(kind==='occurrence')return '반복 회차';
      const doc=documents.find(d=>d.id===docId),line=doc?.lines.find(l=>l.id===lineId);
      return line ? (doc?.title||'제목 없는 문서')+' · '+line.text : '원문을 찾을 수 없는 할 일';
    });
  }catch{/* The original is still available when a summary cannot be read. */}
  return <details><summary>{preservedTitle(row)}</summary><p>{reasons[row.reason]}</p>
    {row.reason==='repeat-history-preserved'&&<><p>원래 줄 번호 · {row.line_id}</p><p>완료한 날 · {days.join(', ')}</p></>}
    {items.length>0&&<ol>{items.map((item,index)=><li key={index}>{item}</li>)}</ol>}
    <details><summary>저장된 원본 보기</summary><pre>{row.raw}</pre></details>
  </details>;
}
