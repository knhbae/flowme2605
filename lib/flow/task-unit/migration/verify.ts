import { textWorkspaceModel as M, type TextDocument, type TextWorkspaceState } from '../../integrated-poc/text-workspace';
import { programRepeatLine } from '../../integrated-poc/repeat-commands';
import { readProgramRepeatMarker } from '../../integrated-poc/repeat-line';
import { isPreservedSetting,type Answers,type Checks,type MigrationAccount,type MigrationPlan } from './types';
import { countPlan, planMigration, property } from './plan';
import { hash, readAnswers, unfiled } from './questions';
import { migrationText } from './serialization';
import { excludedLegacyTasks } from './preserved';

const equal = (a: unknown,b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Rebuild immediately-after-migration v11 rows. Ledger spelling preserves format and review-only material.
 * Task text and completion, folder ownership and retained progress are read from the preview destinations. */
function rebuildV11(account: MigrationAccount, plan: MigrationPlan, merges: Map<string,string>): TextWorkspaceState {
  const state=account.space.text, tasks=new Map(plan.tasks.map(t=>[t.id,t]));
  const docs=new Map<string,TextDocument['lines']>();
  const ids=new Set<string>();
  const byMemo=new Map<string,string[]>(), memoLines=new Map<string,string>(), dayLines=new Map<string,string>();
  const dayMemos=new Map(plan.dayMemos.map(m=>[m.id,m.text.split('\n')]));
  const dayOffset=new Map<string,number>();
  for (const line of plan.ledger) {
    if (line.dest==='day-memo' && line.dest_id) {
      const index=dayOffset.get(line.dest_id) ?? 0, value=dayMemos.get(line.dest_id)?.[index];
      if (value!==undefined) dayLines.set(line.line_id,value);
      dayOffset.set(line.dest_id,index+1);
    }
    if (line.dest==='task-memo' && line.dest_id) {
      if (!byMemo.has(line.dest_id)) byMemo.set(line.dest_id,[]);
      byMemo.get(line.dest_id)!.push(line.line_id);
    }
  }
  const invalidFields=new Set(plan.ledger.filter(l=>l.kind==='field' && l.dest==='task-memo').map(l=>l.line_id));
  for (const [id,lines] of byMemo) {
    const parts=tasks.get(id)?.memo?.split('\n') ?? [];
    [...lines.filter(x=>!invalidFields.has(x)),...lines.filter(x=>invalidFields.has(x))].forEach((line,i)=>{
      if (parts[i]!==undefined) memoLines.set(line,parts[i]);
    });
  }
  const historicalLines = new Set(plan.ledger.filter(l=>l.kind==='duplicate-document' || l.note==='archived-document' || l.note==='excluded-item'||l.note==='duplicate-task').map(l=>l.line_id));
  for (const l of plan.ledger) {
    let raw=dayLines.get(l.line_id) ?? l.raw;
    if (memoLines.has(l.line_id)) {
      const prefix=l.kind==='task-memo' && /^ *-\s+메모:\s*/.exec(l.raw);
      raw=(prefix ? prefix[0] : '')+memoLines.get(l.line_id);
    }
    if (l.dest==='field' && l.dest_id) {
      const owner=tasks.get(l.dest_id), prop=property.exec(raw);
      if (owner && prop) {
        const value=owner[l.dest_field as 'do_date'|'do_time'|'due_date'|'wait_since'];
        const lexical=prop[2].trim(), short=/^(\d{1,2})[./-](\d{1,2})$/.exec(lexical);
        const same=lexical===value || lexical==='미정' && value===null ||
          l.dest_field==='due_date' && short && value?.slice(5)===short[1].padStart(2,'0')+'-'+short[2].padStart(2,'0');
        if (!same) raw=raw.slice(0,raw.length-prop[2].length)+(value ?? '미정');
      }
    }
    const t=tasks.get(l.line_id);
    if (t) {
      const checkbox=/^( *-\s+\[)([^\]]*)(\](?:\s+|$))(\s*)(.*?)(\s*)$/.exec(raw);
      if (checkbox) {
        const wasNumeric=!/^[ xX]$/.test(checkbox[2]);
        // Retain the original token form (1.0, 100%, X) when it expresses the destination.
        const same=wasNumeric ? M.parseProgressToken(checkbox[2]).percent===t.percent : ((t.status==='done')===/^x$/i.test(checkbox[2]));
        const token=same ? checkbox[2] : wasNumeric ? String(t.percent)+'%' : t.status==='done'?'x':' ';
        raw=checkbox[1]+token+checkbox[3]+checkbox[4]+t.title+checkbox[6];
      }
    }
    if (!docs.has(l.doc_id)) docs.set(l.doc_id,[]);
    docs.get(l.doc_id)!.push({id:l.line_id,text:raw});ids.add(l.line_id);
  }
  const projectDoc=<T extends TextDocument>(doc:T):T=>{
    const folder=merges.get(doc.folderId) ?? doc.folderId;
    return {...doc,folderId:folder,folder:state.folders.find(f=>f.id===folder)!.title,lines:docs.get(doc.id) ?? []};
  };
  const scopeMap=(original:Record<string,string>)=>Object.fromEntries(Object.entries(original).filter(([id])=>ids.has(id)).map(([id,old])=>[
    id,tasks.has(id) ? tasks.get(id)!.folder_id ?? unfiled : merges.get(old) ?? old
  ]));
  const records=new Map(plan.dayRecords.map(r=>[JSON.stringify([r.task_id,r.day]),r]));
  return {...state,documents:state.documents.map(projectDoc),flows:state.flows.map(projectDoc),
    folders:state.folders.filter(f=>!merges.has(f.id)).map(f=>({...f,parentId:f.parentId ? merges.get(f.parentId) ?? f.parentId : null})),
    taskScopes:scopeMap(state.taskScopes),itemScopes:scopeMap(state.itemScopes),
    bindings:state.bindings.map(b=>b.kind==='scope'?{...b,scopeId:merges.get(b.scopeId) ?? b.scopeId}:{...b}),
    progressRecords:state.progressRecords.flatMap(p=>{
      if (historicalLines.has(p.taskId)) return [p];
      const r=records.get(JSON.stringify([p.taskId,p.date]));
      return r && r.percent!==null ? [{taskId:r.task_id,date:r.day,percent:r.percent}] : [];
    })};
}

export function verifyMigration(account: MigrationAccount, answers: Answers, plan: MigrationPlan): Checks {
  const failed: Checks={lines:false,tasks:false,completion:false,progress:false,fields:false,repeatsAndImports:false,characters:false,roundTrip:false,deterministic:false};
  const again=planMigration(account,answers,plan.rulesVersion);
  if (again.status!=='preview') return failed;
  const expected=again.plan, state=account.space.text, docs=[...state.documents,...state.flows];
  const choices=readAnswers(again.questions,answers,state);
  if (typeof choices!=='object') return failed;
  const rows=plan.ledger, counts=countPlan(plan), tasks=new Map(plan.tasks.map(t=>[t.id,t]));
  const originalLines=docs.flatMap(d=>d.lines.map((l,i)=>({id:l.id,doc:d.id,index:i,raw:l.text})));
  const lines=counts.lines===plan.counts.lines && rows.length===originalLines.length && rows.every((r,i)=>{
    const source=originalLines[i];return r.doc_id===source.doc && r.line_index===source.index && r.line_id===source.id && r.raw===source.raw;
  });
  const sources=new Map(docs.flatMap(doc=>M.parseDocument(doc,state).items.map(item=>[item.id,item] as const)));
  const canonical=M.tasks(state);
  const links=new Set(state.bindings.filter(b=>b.kind==='task').map(b=>b.lineId));
  const skip=new Set([...choices.omitted.keys(),...account.space.archivedDocumentIds,...Object.keys(account.space.documentTrash ?? {})]);
  const excluded=excludedLegacyTasks(account.space);
  const duplicates=new Map(expected.ledger.filter(l=>l.note==='duplicate-task').map(l=>[l.line_id,l.dest_id]));
  for (const copy of account.space.copies) for (const [step,id] of Object.entries(copy.itemLines)) if (!copy.includedItemIds.includes(step)) excluded.add(id);
  const active=(id:string) => {
    let item=sources.get(id);
    if (!item || links.has(id) || skip.has(item.docId) || duplicates.has(id)) return false;
    while (item) {if (excluded.has(item.id)) return false;item=item.parentItemId ? sources.get(item.parentItemId) : undefined;}
    return true;
  };
  const ids=[...sources.keys()].filter(active);
  const want=new Map(expected.tasks.map(t=>[t.id,t]));
  const sameTasks=tasks.size===plan.tasks.length && ids.length===tasks.size && canonical.filter(t=>active(t.id)).every(t=>tasks.has(t.id)) &&
    ids.every(id=>{const t=tasks.get(id), item=sources.get(id)!,w=want.get(id);return t && w && t.title===item.title && t.do_date===item.date &&
      t.do_unit===(item.date?'day':'none') && t.folder_id===w.folder_id && t.parent_id===w.parent_id && t.sort_key===w.sort_key && equal(t.origin,w.origin);}) &&
    equal(plan.folders,expected.folders) && counts.tasks===plan.counts.tasks && counts.folders===plan.counts.folders;
  const completion=ids.every(id=>(tasks.get(id)?.status)===(sources.get(id)!.done?'done':'open')) &&
    plan.tasks.filter(t=>t.parent_id && t.status==='done').length===expected.tasks.filter(t=>t.parent_id && t.status==='done').length &&
    counts.subtasks===plan.counts.subtasks && counts.done===plan.counts.done;
  const recs=new Map(plan.dayRecords.map(r=>[JSON.stringify([r.task_id,r.day]),r]));
  const latest=new Map<string,(typeof state.progressRecords)[number]>();
  for (const r of state.progressRecords) if (!latest.has(r.taskId) || latest.get(r.taskId)!.date<r.date) latest.set(r.taskId,r);
  const progress=recs.size===plan.dayRecords.length && counts.dayRecords===plan.counts.dayRecords &&
    state.progressRecords.filter(r=>active(r.taskId)).every(r=>recs.get(JSON.stringify([r.taskId,r.date]))?.percent===r.percent) &&
    equal(plan.excludedProgress,state.progressRecords.filter(r=>!active(r.taskId))) && equal(plan.dayRecords,expected.dayRecords) &&
    ids.every(id=>{const item=sources.get(id)!,t=tasks.get(id),last=latest.get(id);return t && t.percent===(item.inputPercent ?? (item.done?100:last && last.percent < 100 ?last.percent:0)) && t.done_on===(last?.percent===100 ?last.date:null);});
  const memoParts=new Map<string,{normal:string[];invalid:string[]}>();
  for (const l of rows) if (l.dest==='task-memo' && l.dest_id) {
    if (!memoParts.has(l.dest_id)) memoParts.set(l.dest_id,{normal:[],invalid:[]});
    const prop=property.exec(l.raw), parts=memoParts.get(l.dest_id)!;
    if (l.kind==='field') parts.invalid.push(l.raw);
    else parts.normal.push(prop?.[1]==='메모' ? prop[2] : l.raw);
  }
  const fields=ids.every(id=>{
    const t=tasks.get(id),item=sources.get(id)!,parts=memoParts.get(id);
    return t && t.memo===(parts?[...parts.normal,...parts.invalid].join('\n'):null) && t.do_time===(item.date ? item.time : null) &&
      t.due_date===(item.due ?? null) && t.wait_since===(item.waitSince ?? null) && t.first_date===null && t.postpone_count===0;
  });
  const repeatCandidates=canonical.filter(t=>active(t.id) && t.date && readProgramRepeatMarker(t.title) && !programRepeatLine(account.space,t.id,canonical)?.block);
  const repeatIds=new Set(repeatCandidates.map(task=>task.id));
  const unmatched=Object.entries(account.space.recurrenceExecution?.lines??{}).filter(([id,days])=>days.length && !repeatIds.has(id));
  const histories=plan.reviews.filter(r=>r.reason==='repeat-history-preserved');
  const allHistoryPreserved=equal(plan.retainedRepeatDays,unmatched.map(([line_id,days])=>({line_id,days}))) &&
    histories.length===unmatched.length && unmatched.every(([lineId,days],i)=>histories[i].doc_id==='space.recurrenceExecution.lines' &&
      histories[i].line_id===lineId && histories[i].raw===migrationText({lineId,days}));
  const series=account.space.personalAuthoring?.series ?? [];
  const preserved=plan.reviews.filter(r=>r.reason==='legacy-series-preserved');
  const allSeriesPreserved=preserved.length===series.length && series.every((original,index)=>{
    const copy=preserved[index];
    return copy.line_index===index && copy.line_id===original.id && copy.raw===migrationText(original);
  });
  const repeatsAndImports=allSeriesPreserved && allHistoryPreserved &&
    equal(plan.reviews.filter(r=>isPreservedSetting(r.reason)),expected.reviews.filter(r=>isPreservedSetting(r.reason))) &&
    repeatCandidates.length===plan.repeats.length && repeatCandidates.every(t=>{
    const r=plan.repeats.find(r=>r.id===t.id); return r && r.next_date===t.date && r.title===t.title &&
      equal(r.rule,readProgramRepeatMarker(t.title)!.rule) && equal(r.occurrences,(account.space.recurrenceExecution?.lines?.[t.id] ?? []).map(day=>({day,done:true,title_snapshot:t.title})));
  }) && equal(plan.imports,expected.imports) && plan.imports.every(im=>im.items.every(i=>i.date===sources.get(i.task_id)?.date && i.done===sources.get(i.task_id)?.done && tasks.get(i.task_id)?.origin.step_id===i.step_id));
  const dayParts=new Map<string,string[]>(),reviewIds=new Set(plan.reviews.map(r=>r.id)),folderIds=new Set(plan.folders.map(f=>f.id));
  const characters=lines && rows.every((l,i)=>{
    const w=expected.ledger[i];
    if (!w || l.kind!==w.kind || l.dest!==w.dest || l.dest_id!==w.dest_id || l.dest_field!==w.dest_field || l.note!==w.note) return false;
    if (l.dest==='day-memo' && l.dest_id) {
      if (!dayParts.has(l.dest_id)) dayParts.set(l.dest_id,[]);
      dayParts.get(l.dest_id)!.push(l.raw);return true;
    }
    if (l.dest==='none') return ['duplicate-document','blank','date-header','empty-task'].includes(l.kind) ||
      (l.kind==='folder-name-line' && answers.pendingFolders==='keep-without' && l.note==='kept-without-folder') ||
      (l.kind==='legacy-only' && ['archived-document','excluded-item','duplicate-task-text'].includes(l.note ?? ''));
    if (l.dest==='review') return !!l.dest_id && reviewIds.has(l.dest_id);
    if (l.dest==='folder') return l.dest_id===null || folderIds.has(l.dest_id);
    if (l.dest==='day-record') return !!l.dest_id && recs.has(l.dest_id);
    if (l.dest==='field') {
      const field=l.dest_field as 'do_date'|'due_date'|'wait_since'|'do_time',t=tasks.get(l.dest_id ?? ''),prop=property.exec(l.raw);
      if (!t || !prop) return false;
      const lexical=prop[2].trim(), short=/^(\d{1,2})[./-](\d{1,2})$/.exec(lexical);
      if (field==='due_date' && short) {
        const section=sources.get(t.id)?.groupDate;
        return !!section && t.due_date===section.slice(0,4)+'-'+short[1].padStart(2,'0')+'-'+short[2].padStart(2,'0');
      }
      return lexical===t[field] || field==='do_date' && lexical==='미정' && t.do_date===null;
    }
    return !!l.dest_id && tasks.has(l.dest_id);
  }) && plan.dayMemos.length===dayParts.size && plan.dayMemos.every(m=>dayParts.get(m.id)?.join('\n')===m.text) &&
    equal(plan.dayMemos,expected.dayMemos) && equal(plan.reviews,expected.reviews) && counts.review===plan.counts.review && counts.dayMemos===plan.counts.dayMemos;
  const rebuilt=lines ? rebuildV11(account,plan,choices.merges) : null;
  const roundTrip=!!rebuilt && M.validate(rebuilt) && sameTasks && completion && fields && progress && (() => {
    const back=new Map([...rebuilt.documents,...rebuilt.flows].flatMap(doc=>M.parseDocument(doc,rebuilt).items.map(item=>[item.id,item] as const)));
    const signature=(t:(typeof canonical)[number])=>[t.id,t.title,t.done,t.date,t.time,t.due ?? null,t.waitSince ?? null,t.note,t.subchecks.map(s=>[s.id,s.title,s.done])];
    return M.tasks(rebuilt).filter(t=>active(t.id)).every(t=>equal(signature(t),signature(sources.get(t.id)!))) &&
      ids.every(id=>back.has(id) && equal(signature(back.get(id)!),signature(sources.get(id)!)) && (rebuilt.itemScopes[id]===unfiled ? null : rebuilt.itemScopes[id])===tasks.get(id)!.folder_id);
  })();
  // Digest the exact serialization (no canonicalization, no normalization of array or object ordering).
  const deterministic=hash(JSON.stringify(plan))===hash(JSON.stringify(expected));
  return {lines,tasks:sameTasks,completion,progress,fields,repeatsAndImports,characters,roundTrip,deterministic};
}
