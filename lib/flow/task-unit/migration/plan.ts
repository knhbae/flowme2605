import { programContinuedLines, PROGRAM_CONTINUE_LINE } from '../../integrated-poc/continuation';
import { readProgramRepeatMarker } from '../../integrated-poc/repeat-line';
import { programRepeatLine } from '../../integrated-poc/repeat-commands';
import { isProgramExecutionTimelineOrders } from '../../integrated-poc/recurrence-order-contract';
import { isProgramRecurrenceExecutionState } from '../../integrated-poc/recurrence-state-validation';
import { validateProgramRecurrencePlans } from '../../integrated-poc/program-recurrence-plan-state-validation';
import { programRecord } from '../../integrated-poc/program-data';
import { validatePersonalAuthoring } from '../../integrated-poc/personal-authoring';
import { textWorkspaceModel as M, type TextProgressRecord, type TextRow } from '../../integrated-poc/text-workspace';
import { isTuDate } from '../compute/dates';
import { migrationText } from './serialization';
import { excludedLegacyTasks, orderMigratedTasks, preserve } from './preserved';
import { partialDuplicateIndex, partialTaskAliases } from './partial-duplicates';
import { TU_MEMO_LIMIT } from '../model/limits';
import { askDocuments, derivedId, folderKey, pendingFolderName, readAnswers, unfiled } from './questions';
import type { Answers, Destination, Kind, LedgerRow, MigrationAccount, MigrationPlan, PlanResult, ProjectedRecord,
  ProjectedTask, Questions, ReviewReason, SourceRef } from './types';

export const property = /^ *-\s+(날짜|메모|시간|마감|기다림):\s*(.*)$/;
export const fieldName: Record<string,'do_date'|'do_time'|'due_date'|'wait_since'> = {날짜:'do_date',시간:'do_time',마감:'due_date',기다림:'wait_since'};
const hasEntries = (value: object | undefined) => !!value && Object.keys(value).length > 0;
const length = (value: string) => Array.from(value).length;
const orderKey = (i: number) => i.toString(36).padStart(6,'0');
const recordKey = (id: string, day: string) => JSON.stringify([id,day]);

export function countPlan(p: MigrationPlan): MigrationPlan['counts'] {
  return { lines:p.ledger.length, tasks:p.tasks.length, subtasks:p.tasks.filter(t=>t.parent_id !== null).length,
    done:p.tasks.filter(t=>t.status === 'done').length, folders:p.folders.length, dayRecords:p.dayRecords.length,
    dayMemos:p.dayMemos.length, review:p.reviews.length };
}
/** A local calculation. Unsupported input retains its original in memory, with no partial plan. */
export function planMigration(account: MigrationAccount, answers: Answers, rulesVersion: number): PlanResult {
  const source=readMigrationSource(account,answers,rulesVersion);
  if(source.status!=='ready')return source;
  // Compare the actual destination fields, including indented memo lines and the
  // current percent of a reopened task. Both choices use the same projection.
  const all=project(source,new Map());
  if(all.status!=='preview'||!source.partial.questions.length)return all;
  const aliases=partialTaskAliases(source.partial,source.omitted,source.partialChoices,all.plan.tasks);
  return aliases.size?project(source,aliases):all;
}

function readMigrationSource(account: MigrationAccount,answers:Answers,rulesVersion:number) {
  const hold = (...reasons: string[]): PlanResult => ({status:'unsupported',reasons,source:account});
  if (rulesVersion !== 1) return hold('unknown-rules-version');
  const space = account?.space, text = space?.text;
  if (!M.validate(text)) return hold('invalid-v11');
  if (!Array.isArray(space.copies) || !Array.isArray(space.archivedDocumentIds) || !programRecord(space.timelineOrders) ||
      !programRecord(space.legacyTimelinePolicies) || !Array.isArray(space.savedBindings)) return hold('invalid-space');
  if(space.savedBindings.some(binding=>!binding || !programRecord(binding.itemLines) ||
    Object.values(binding.itemLines).some(id=>typeof id!=='string')))return hold('invalid-space');
  if (!programRecord(answers) || (answers.documents!==undefined && (!Array.isArray(answers.documents) ||
      answers.documents.some(q=>!q || !Array.isArray(q.pair) || q.pair.length!==2 || q.pair.some(id=>typeof id!=='string')))) ||
      (answers.partialDuplicates!==undefined && (!Array.isArray(answers.partialDuplicates) || answers.partialDuplicates.some(q=>
        !q || !Array.isArray(q.pair)||q.pair.length!==2||q.pair.some(id=>typeof id!=='string')||q.pair[0]===q.pair[1]||!['once','both'].includes(q.keep)))) ||
      (answers.mergeFolders!==undefined && (!Array.isArray(answers.mergeFolders) || answers.mergeFolders.some(q=>!q || typeof q.from!=='string' || typeof q.into!=='string')))) return hold('invalid-answers');
  const authoring=space.personalAuthoring;
  if (authoring && (!Array.isArray(authoring.series) || !Array.isArray(authoring.flows) ||
    authoring.series.length && !validatePersonalAuthoring(authoring,text))) return hold('legacy-series');
  if (space.recurrencePlans && !validateProgramRecurrencePlans(space.recurrencePlans)) return hold('recurrence-plans');
  if (space.recurrenceExecution && !isProgramRecurrenceExecutionState(space.recurrenceExecution)) return hold('unsupported-recurrence-execution');
  if (space.executionTimelineOrders!==undefined && !isProgramExecutionTimelineOrders(space.executionTimelineOrders)) return hold('invalid-timeline-order');
  if (Object.values(space.timelineOrders).some(ids => !Array.isArray(ids) || ids.some(id => typeof id !== 'string') || new Set(ids).size !== ids.length)) return hold('invalid-timeline-order');

  const docs = [...text.documents,...text.flows];
  const invalidText=(s:string)=>/[\u0000\uD800-\uDFFF]/u.test(s);
  if (text.folders.some(f=>invalidText(f.title) || invalidText(f.id)) || docs.some(d=>invalidText(d.id) || invalidText(d.title) ||
      d.lines.some(l=>invalidText(l.id) || invalidText(l.text)))) return hold('source-text-not-representable');
  const analyses = docs.map(doc=>M.parseDocument(doc,text));
  const archived = new Set([...space.archivedDocumentIds,...Object.keys(space.documentTrash ?? {})]);
  let sourceExcluded:Set<string>;
  try{sourceExcluded=excludedLegacyTasks(space);}catch{return hold('invalid-space');}
  const activeDocuments=text.documents.flatMap((doc,i)=>archived.has(doc.id)?[]:[{doc,id:doc.id,items:analyses[i].items,taskCount:analyses[i].items.length}]);
  const links = new Map(text.bindings.filter(b=>b.kind==='task').map(b=>[b.lineId,b.taskId]));
  const partial=partialDuplicateIndex(activeDocuments,askDocuments(text,activeDocuments),sourceExcluded,new Set(links.keys()));
  const questions: Questions = {duplicates:partial.whole,...(partial.questions.length?{partialDuplicates:partial.questions}:{}),folderLines:0};
  const decisions = readAnswers(questions,answers,text);
  for (let n=0;n<docs.length;n++) if (!archived.has(docs[n].id) && !(typeof decisions === 'object' && decisions.omitted.has(docs[n].id)))
    questions.folderLines += analyses[n].rows.filter(r=>r.kind==='note' && pendingFolderName(r.text)!==null).length;
  if (decisions === 'invalid') return hold('invalid-answers');
  if (decisions === 'missing' || (questions.folderLines && !answers.pendingFolders)) return {status:'questions' as const,questions};
  const {omitted,merges,partialChoices} = decisions;
  const folderId = (id: string | null | undefined) => id && id !== unfiled ? merges.get(id) ?? id : null;
  const positions = new Map(docs.flatMap((d,i) => analyses[i].items.map(item=>[item.id,{doc:d,item}] as const)));
  const canon = M.tasks(text), canonIds = new Set(canon.map(t=>t.id));
  return {status:'ready' as const,space,text,docs,analyses,archived,authoring,answers,questions,omitted,merges,folderId,positions,canon,canonIds,
    links,hold,sourceExcluded,partial,partialChoices};
}

function project(source:Extract<ReturnType<typeof readMigrationSource>,{status:'ready'}>,aliases:Map<string,string>):PlanResult {
  const {space,text,docs,analyses,archived,authoring,answers,questions,omitted,merges,folderId,positions,canon,canonIds,links,hold,sourceExcluded}=source;
  const excluded=new Set(sourceExcluded);
  const plan: MigrationPlan = {rulesVersion:1,ledger:[],tasks:[],folders:[],dayRecords:[],dayMemos:[],reviews:[],repeats:[],imports:[],
    excludedProgress:[],retainedRepeatDays:[],folderMerges:[...merges].map(([from,into])=>({from,into})),
    needsTables:[],blockers:[],counts:{lines:0,tasks:0,subtasks:0,done:0,folders:0,dayRecords:0,dayMemos:0,review:0}};
  // A series is account metadata, never a document line. Its original array position and
  // every saved version and round remain readable without adding a task or starting a repeat.
  for (const [index,series] of (authoring?.series ?? []).entries()) {
    plan.reviews.push({id:derivedId('legacy-series',series.id),reason:'legacy-series-preserved',
      doc_id:'space.personalAuthoring.series',line_index:index,line_id:series.id,raw:migrationText(series)});
  }
  const gap = (table: MigrationPlan['needsTables'][number]) => { if (!plan.needsTables.includes(table)) plan.needsTables.push(table); };
  if(space.savedBindings.length)preserve(plan,'legacy-settings-preserved','savedBindings','savedBindings',space.savedBindings);
  if(space.legacySnapshot)preserve(plan,'legacy-settings-preserved','legacySnapshot','legacySnapshot',space.legacySnapshot);
  if(hasEntries(space.recurrencePlans?.owners))preserve(plan,'legacy-settings-preserved','recurrencePlans','recurrencePlans',space.recurrencePlans);
  if(hasEntries(space.recurrenceExecution?.entries))preserve(plan,'legacy-settings-preserved','recurrenceExecution.entries','entries',space.recurrenceExecution!.entries);
  const block = (code: string, sourceId: string) => { plan.blockers.push({code,sourceId}); };
  const taskById = new Map<string,ProjectedTask>(), included = new Set<string>();
  const stepByLine = new Map<string,string>(), copyDocs = new Set<string>();
  const copyIds=new Set<string>();
  const duplicateSources:{ref:SourceRef;folder:string|null;target:string}[]=[];
  for (const folder of text.folders) if (folder.id !== unfiled && !merges.has(folder.id))
    plan.folders.push({id:folder.id,title:folder.title,parent_id:folderId(folder.parentId),sort_key:orderKey(plan.folders.length),color:null,icon:null});
  for (const copy of space.copies) {
    if (!copy || !programRecord(copy.itemLines) || !programRecord(copy.subcheckLines) ||
      Object.values(copy.subcheckLines).some(children=>!programRecord(children))) return hold('invalid-flow-copy');
    const flow = text.flows.find(d=>d.id===copy.documentId);
    if (!flow || copyDocs.has(flow.id) || !copy.id || copyIds.has(copy.id) || !copy.flowId || !copy.baseVersionId || !copy.itemLines ||
        !Array.isArray(copy.includedItemIds) || (copy.anchor!==null && !isTuDate(copy.anchor))) return hold('flow-copy-adapter-required');
    copyIds.add(copy.id);
    let preserveCopy=!!(copy.kindHandoffs || copy.recurrence || copy.checkResolutions || hasEntries(copy.itemOverrides));
    copyDocs.add(flow.id);
    if (archived.has(flow.id)) {preserve(plan,'legacy-settings-preserved','copies',copy.id,copy);continue;}
    if (copy.includedItemIds.some(id => !Object.hasOwn(copy.itemLines,id))) return hold('unmapped-flow-item');
    const imported: MigrationPlan['imports'][number] = {id:copy.id,folder_id:flow.id,
      flow_ref:{legacy:{flowId:copy.flowId,baseVersionId:copy.baseVersionId}},anchor_date:copy.anchor,items:[]};
    plan.imports.push(imported);
    plan.folders.push({id:flow.id,title:flow.title,parent_id:folderId(flow.folderId),sort_key:orderKey(plan.folders.length),color:null,icon:null});
    const nativeLines=new Set(flow.lines.map(l=>l.id)),retainedId=space.retentionDocuments?.[flow.id];
    const retainedLines=new Set(retainedId && archived.has(retainedId)?text.documents.find(d=>d.id===retainedId)?.lines.map(l=>l.id):[]);
    for (const [step,id] of Object.entries(copy.itemLines)) {
      const origin = positions.get(id);
      if(!copy.includedItemIds.includes(step))excluded.add(id);
      if(retainedLines.has(id)||nativeLines.has(id)&&!canonIds.has(id)){preserveCopy=true;continue;}
      if (!origin || origin.doc.id !== flow.id || stepByLine.has(id)) return hold('unmapped-flow-item');
      stepByLine.set(id,step);
      if (!excluded.has(id)) imported.items.push({step_id:step,task_id:id,date:origin.item.date,done:origin.item.done});
    }
    if(preserveCopy)preserve(plan,'legacy-settings-preserved','copies',copy.id,copy);
  }
  // A private authored Flow and an old saved binding each have their own document and
  // task scopes without a public-copy entry. Keep that folder without creating an import.
  for(const flow of text.flows)if(!copyDocs.has(flow.id)){
    const owner=authoring?.flows?.find(item=>item.flowId===flow.id);
    if(owner)preserve(plan,'legacy-settings-preserved','personalAuthoring.flows',flow.id,owner);
    else if(!space.savedBindings.some(binding=>binding.documentId===flow.id))
      preserve(plan,'legacy-settings-preserved','text.flows',flow.id,{documentId:flow.id,sourceVersion:flow.sourceVersion});
    copyDocs.add(flow.id);
    if(!archived.has(flow.id))plan.folders.push({id:flow.id,title:flow.title,parent_id:folderId(flow.folderId),sort_key:orderKey(plan.folders.length),color:null,icon:null});
  }
  if (plan.imports.length) gap('flow-imports');
  for (const {doc,item} of positions.values()) if (!links.has(item.id) && !archived.has(doc.id) && !omitted.has(doc.id) &&
    !excluded.has(item.id) && (!item.parentItemId || !excluded.has(item.parentItemId))) included.add(item.id);
  else if (!links.has(item.id)) excluded.add(item.id);
  const latest = new Map<string,TextProgressRecord>(), records = new Map<string,ProjectedRecord>();
  for (const rec of text.progressRecords) {
    if (!included.has(rec.taskId)||aliases.has(rec.taskId)) {plan.excludedProgress.push({...rec}); continue;}
    if (!latest.has(rec.taskId) || latest.get(rec.taskId)!.date < rec.date) latest.set(rec.taskId,rec);
    records.set(recordKey(rec.taskId,rec.date),{task_id:rec.taskId,day:rec.date,percent:rec.percent,source:'migration',memo:null,do_time:null,done_subtask_ids:null});
  }
  const continuations = docs.some(d=>d.lines.some(r=>r.text.includes('[>]'))) ? programContinuedLines(text) : [];
  const continued = new Map(continuations.map(r=>[r.lineId,r]));
  const matchReceiver = (id: string | null): string | null => {
    const seen = new Set<string>();
    while (id && !included.has(id)) {
      if (seen.has(id)) return null;
      seen.add(id);
      const hop = continued.get(id);
      if (!hop || omitted.has(hop.docId) || archived.has(hop.docId)) return null;
      id = hop.received;
    }
    return id;
  };
  const handledLogs = new Set<string>();
  for (let i=0;i<docs.length;i++) {
    const doc = docs[i], {rows,issues} = analyses[i];
    const issueAt = new Map(issues.map(q=>[q.lineId,q.code]));
    const rowsById = new Map(rows.map(r=>[r.id,r]));
    const names = new Map<string,string | null>();
    let scopeMismatch: Set<string> | undefined;
    const memos = new Map<string,string[]>(), invalidMemos = new Map<string,string[]>();
    const lastField = new Map<string,string>();
    for (const row of rows) if (row.kind==='property' && row.taskId) {
      const prop=property.exec(row.text);
      if (prop && prop[1]!=='메모') lastField.set(JSON.stringify([row.taskId,prop[1]]),row.id);
    }
    const textFileFolder = copyDocs.has(doc.id) ? doc.id : doc.folderId;
    let previousMemo: MigrationPlan['dayMemos'][number] | undefined;
    let previousMemoLength=0;
    let fenceOwner: TextRow | undefined;
    for (const row of rows) {
      const ref: SourceRef = {doc_id:doc.id,line_index:row.index,line_id:row.id,raw:row.text};
      const trace = (kind: Kind,dest: Destination,id: string | null=null,extra: Pick<LedgerRow,'dest_field'|'note'>={}) => {
        plan.ledger.push({...ref,kind,dest,dest_id:id,...extra});
        if (dest!=='day-memo') previousMemo=undefined;
      };
      const review = (reason: ReviewReason) => {
        const id=derivedId('review',doc.id,row.id,reason);
        plan.reviews.push({...ref,id,reason});
        return id;
      };
      if (omitted.has(doc.id)) {trace('duplicate-document','none',null,{note:omitted.get(doc.id)});continue;}
      if (archived.has(doc.id)) {trace('legacy-only','none',null,{note:'archived-document'});continue;}
      if (row.kind !== 'fence') fenceOwner=undefined;
      else if (!fenceOwner || row.parentLineId) fenceOwner=row;
      const context = row.kind==='fence' && fenceOwner ? fenceOwner : row;
      const ancestors: TextRow[] = [];
      let at = context.parentLineId && rowsById.get(context.parentLineId);
      while (at) {ancestors.push(at);at=at.parentLineId && rowsById.get(at.parentLineId);}
      if (excluded.has(row.id) || ancestors.some(a=>excluded.has(a.id))) {trace('legacy-only','none',null,{note:'excluded-item'});continue;}
      if (row.kind==='blank') {trace('blank','none');continue;}
      if (row.kind==='date') {if (row.valid===false) review('bad-date-header');trace('date-header','none');continue;}
      const scope = folderId(context.ancestorScopeId ?? textFileFolder);
      const pending = ancestors.find(a=>names.has(a.id));
      const requestedFolder = pending ? names.get(pending.id) : null;
      const duplicate=aliases.get(row.id);
      if(duplicate){
        duplicateSources.push({ref,folder:folderId(text.itemScopes[row.id])??requestedFolder??null,target:duplicate});
        trace('task','task',duplicate,{note:'duplicate-task'});continue;
      }
      const taskOwner=ancestors.find(a=>included.has(a.id));
      if(taskOwner&&aliases.has(taskOwner.id)&&!included.has(row.id)&&!links.has(row.id)){
        trace('legacy-only','none',null,{note:'duplicate-task-text'});continue;
      }
      const dayMemo = (kind: Kind, force=false) => {
        const place = requestedFolder ?? scope;
        if (!context.groupDate && !place) {trace(force ? kind : 'legacy-only','review',review('no-place-text'));return;}
        const rowLength=length(row.text);
        if(rowLength>TU_MEMO_LIMIT){trace(kind,'review',review('long-memo'));return;}
        if (!previousMemo || previousMemo.day!==context.groupDate || previousMemo.folder_id!==place || previousMemoLength+1+rowLength>TU_MEMO_LIMIT) {
          previousMemo={id:derivedId('memo',doc.id,row.id),day:context.groupDate,folder_id:place,text:row.text};
          plan.dayMemos.push(previousMemo);
          previousMemoLength=rowLength;
        } else {previousMemo.text+='\n'+row.text;previousMemoLength+=1+rowLength;}
        trace(kind,'day-memo',previousMemo.id);
      };
      if (row.kind==='scope') {trace('folder-line','folder',folderId(row.scopeId),merges.has(row.scopeId!) ? {note:'merged-from '+row.scopeId} : {});continue;}
      const name = row.kind==='note' ? pendingFolderName(row.text) : null;
      if (name!==null) {
        if (answers.pendingFolders==='match') {
          const exact=text.folders.filter(f=>f.id!==unfiled && f.title===name);
          const candidates=exact.length ? exact : text.folders.filter(f=>f.id!==unfiled && folderKey(f.title)===folderKey(name));
          const unique=[...new Set(candidates.map(f=>folderId(f.id)!) )];
          names.set(row.id,unique.length===1 ? unique[0] : null);
          if (unique.length===1) trace('folder-name-line','folder',unique[0]);
          else trace('folder-name-line','review',review('folder-name-ambiguous'));
        } else {names.set(row.id,null);trace('folder-name-line','none',null,{note:'kept-without-folder'});}
        continue;
      }
      const linked=links.get(row.id),target=linked && (aliases.get(linked)??linked);
      if (target) {
        const src=positions.get(target)?.item;
        if (!included.has(target)) {trace('link-line','review',review('missing-linked-task'));continue;}
        if (src?.date!==row.groupDate || text.itemScopes[target] !== (row.ancestorScopeId ?? textFileFolder)) review('link-differs');
        trace('link-line','task',target);continue;
      }
      // An independently parsed task below an old continuation still owns its own children.
      const owners=[row,...ancestors];
      const firstOwner=owners.find(r=>included.has(r.id)||continued.has(r.id));
      const old=firstOwner && continued.get(firstOwner.id);
      if (old) {
        const receiver=matchReceiver(old.received), day=old.day;
        if(receiver&&aliases.has(receiver)){trace('legacy-only','none',null,{note:'duplicate-task-text'});continue;}
        if (!receiver || !day || old.ambiguous) {
          if (row.id===old.lineId) review('continuation-unmatched');
          dayMemo('day-memo',true);continue;
        }
        const key=recordKey(receiver,day);
        let rec=records.get(key);
        if (!rec) {rec={task_id:receiver,day,source:'migration',percent:null,memo:null,do_time:null,done_subtask_ids:null}; records.set(key,rec);}
        if (row.id===old.lineId) {
          if (old.percent!==null && (old.percent>100 || rec.percent!==null && rec.percent!==old.percent)) review('progress-differs');
          else rec.percent=old.percent ?? rec.percent;
        } else if (!PROGRAM_CONTINUE_LINE.test(row.text)) {
          const prop=property.exec(row.text);
          if (prop?.[1]==='시간' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(prop[2])) rec.do_time=prop[2];
          else {
            const value=prop?.[1]==='메모' ? prop[2] : row.text;
            rec.memo=rec.memo===null ? value : rec.memo+'\n'+value;
          }
        }
        trace('day-record','day-record',key);continue;
      }
      if (row.kind==='task' || row.kind==='subcheck') {
        const item=positions.get(row.id)?.item;
        if (!item) {
          if (issueAt.get(row.id)==='empty-task') trace('empty-task','none');
          else trace('legacy-only','review',review('unattached-subcheck'));
          continue;
        }
        const structuralChild=!!item.parentItemId && row.structuralKind==='subcheck';
        const parent=structuralChild && !item.explicitDate ? aliases.get(item.parentItemId!)??item.parentItemId : null;
        const stored=text.itemScopes[row.id];
        const savedFolder=folderId(stored),taskFolder=savedFolder ?? requestedFolder ?? null;
        const placement=!savedFolder && requestedFolder?{note:'matched-folder-name'}:{};
        if (stored!==(row.ancestorScopeId ?? textFileFolder)) {
          scopeMismatch ??= new Set(M.rowMeta(text,doc.id).filter(meta=>meta.scopeMismatch).map(meta=>meta.id));
          if (scopeMismatch.has(row.id)) review('scope-mismatch');
        }
        if (structuralChild && item.explicitDate) review('subtask-with-date');
        if (item.due && item.date && item.due<item.date) review('due-before-date');
        const last=latest.get(row.id);
        const t: ProjectedTask={id:row.id,parent_id:parent,folder_id:taskFolder,title:item.title,memo:null,status:item.done?'done':'open',
          percent:item.inputPercent ?? (item.done ? 100 : last && last.percent<100 ? last.percent : 0),done_on:last?.percent===100 ? last.date : null,
          do_unit:item.date ? 'day':'none',do_date:item.date,do_time:item.date ? item.time : null,due_date:item.due ?? null,wait_since:item.waitSince ?? null,
          sort_key:'',first_date:null,postpone_count:0,origin:{legacy:{doc_id:doc.id,line_index:row.index},...(stepByLine.has(row.id)?{step_id:stepByLine.get(row.id)!}:{})}};
        plan.tasks.push(t);taskById.set(t.id,t);
        const marker=readProgramRepeatMarker(item.title);
        if (marker && item.date && canonIds.has(item.id) && !programRepeatLine(space,item.id,canon)?.block) {
          const days=space.recurrenceExecution?.lines?.[item.id] ?? [];
          plan.repeats.push({id:item.id,title:item.title,rule:marker.rule,next_date:item.date,occurrences:days.map(day=>({day,done:true,title_snapshot:item.title}))});
          handledLogs.add(item.id);trace('repeat','repeat',item.id,placement);
        } else {
          if (marker) review('repeat-off');
          trace(structuralChild?'subtask':'task',structuralChild && parent ? 'subtask' : 'task',item.id,placement);
        }
        continue;
      }
      const owner=ancestors.find(a=>taskById.has(a.id));
      const prop=row.kind==='property' && property.exec(row.text);
      if (owner && (!prop || issueAt.get(row.id)!=='orphan-property')) {
        const id=owner.id;
        const superseded=!!prop && prop[1]!=='메모' && lastField.get(JSON.stringify([id,prop[1]]))!==row.id;
        if (prop && prop[1]!=='메모' && !superseded && !issueAt.get(row.id)?.startsWith('invalid-')) {
          if(prop[1]==='시간' && !taskById.get(id)!.do_date)trace('field','review',review('time-needs-date'));
          else trace('field','field',id,{dest_field:fieldName[prop[1]]});
        } else {
          const invalid=!!prop && !!issueAt.get(row.id)?.startsWith('invalid-');
          const retainedField=invalid || superseded;
          const bucket=retainedField ? invalidMemos : memos;
          if (superseded) review('superseded-property');
          if (invalid) review('bad-property');
          if (!bucket.has(id)) bucket.set(id,[]);
          bucket.get(id)!.push(prop && prop[1]==='메모' ? prop[2] : row.text);
          trace(retainedField?'field':'task-memo','task-memo',id,{dest_field:'memo',...(superseded?{note:'superseded-property'}:{})});
        }
      } else dayMemo('day-memo',!!prop);
    }
    for (const id of new Set([...memos.keys(),...invalidMemos.keys()]))
      taskById.get(id)!.memo=[...memos.get(id) ?? [],...invalidMemos.get(id) ?? []].join('\n');
  }
  for(const {ref,folder,target} of duplicateSources){
    const winner=taskById.get(target);
    if(!winner){block('missing-duplicate-target',ref.line_id);continue;}
    if(winner.folder_id!==folder)plan.reviews.push({...ref,id:derivedId('review',ref.doc_id,ref.line_id,'duplicate-folder'),reason:'duplicate-folder'});
  }
  for (const [id,days] of Object.entries(space.recurrenceExecution?.lines ?? {})) if (days.length && !handledLogs.has(id)) {
    plan.retainedRepeatDays.push({line_id:id,days:[...days]});
    preserve(plan,'repeat-history-preserved','recurrenceExecution.lines',id,{lineId:id,days});
  }
  orderMigratedTasks(space,plan);
  for (const task of plan.tasks) {
    if (task.parent_id && !taskById.has(task.parent_id)) block('missing-parent',task.id);
    if (length(task.title)>2000 || length(task.memo ?? '')>20000) block('task-text-too-long',task.id);
    if ([task.do_date,task.due_date,task.wait_since,task.done_on].some(date=>date!==null && !isTuDate(date))) block('date-out-of-range',task.id);
  }
  for (const folder of plan.folders) if (!length(folder.title) || length(folder.title)>100) block('folder-title-out-of-range',folder.id);
  // Only an explicit 100% record for this child on the same day attests its completion then.
  for (const {taskId,date,percent} of text.progressRecords) {
    const parentId=taskById.get(taskId)?.parent_id;
    const parent=parentId ? records.get(recordKey(parentId,date)) : null;
    if (percent===100 && parent) (parent.done_subtask_ids ??=[]).push(taskId);
  }
  for (const rec of records.values()) {
    if (!isTuDate(rec.day) || length(rec.memo ?? '')>20000) block('day-record-out-of-range',rec.task_id);
    plan.dayRecords.push(rec);
  }
  if (plan.ledger.length) gap('migration-ledger');
  if (plan.reviews.length) gap('review-items');
  if (plan.dayMemos.length) gap('day-memos');
  if (plan.repeats.length) gap('repeats-and-occurrences');
  plan.counts=countPlan(plan);
  return {status:'preview',questions,plan};
}
