import { sha256Sync } from '../../integrated-poc/sha256-sync';
import type { TextDocument, TextWorkspaceState } from '../../integrated-poc/text-workspace';
import type { Answers, Questions } from './types';

import { folderKey,unfiled } from './folder-names';
export { folderKey,unfiled };
export function pendingFolderName(raw: string): string | null {
  if (raw.includes('<!--')) return null;
  const name = /^(?:  )*- \/([^/\r\n]+)$/.exec(raw)?.[1];
  return name?.trim() ? name : null;
}
export const hash = sha256Sync;
/** Source IDs stay unchanged. New IDs have a fixed length even for two maximum-length source IDs. */
export const derivedId = (kind: string, ...source: string[]) => 'mig-' + kind + '-' + hash(JSON.stringify(source));
export const pairKey = (ids:readonly string[])=>JSON.stringify([...ids].sort());
export function askDocuments(text: TextWorkspaceState, docs: {doc:TextDocument;taskCount:number}[]): Questions['duplicates'] {
  const progress = new Map<string, number>();
  for (const r of text.progressRecords) progress.set(r.taskId, (progress.get(r.taskId) ?? 0) + 1);
  const rows = docs.map(({doc,taskCount}) => {
    const lines = doc.lines.map(row => row.text);
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    return { id: doc.id, lines, taskCount, digest: hash(JSON.stringify(lines)), records: doc.lines.reduce((n,r) => n+(progress.get(r.id) ?? 0),0) };
  });
  const pairs: Questions['duplicates'] = [];
  // Near-match prompts never authorize a default. A changed checkbox alone qualifies even for a one-line document.
  const uncheck = (line: string) => line.replace(/^(\s*-\s+\[)(?: |x|X|\d+(?:\.\d+)?%?)(\])/, '$1 $2');
  for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
    const a = rows[i], b = rows[j], n = Math.max(a.lines.length,b.lines.length);
    const limit = Math.max(1,Math.floor(n/10));
    let diff = 0, checkboxOnly = a.lines.length === b.lines.length;
    if (a.digest !== b.digest) {
      if (Math.abs(a.lines.length-b.lines.length) > limit) continue;
      for (let k=0; k<n; k++) if (a.lines[k] !== b.lines[k]) {
        diff++;
        if (uncheck(a.lines[k] ?? '') !== uncheck(b.lines[k] ?? '')) checkboxOnly = false;
        if (!checkboxOnly && diff > limit) break;
      }
      if (!checkboxOnly && (n < 3 || diff > limit || n - diff < 2)) continue;
    }
    pairs.push({pair:[a.id,b.id], differentLines:diff, progressCounts:[a.records,b.records],taskCounts:[a.taskCount,b.taskCount]});
  }
  return pairs;
}
export function readAnswers(questions: Questions, answers: Answers, text: TextWorkspaceState) {
  const omitted = new Map<string,string>(), merges = new Map<string,string>();
  const partialChoices=new Map<string,'once'|'both'>();
  const partialPairs=new Set((questions.partialDuplicates??[]).map(q=>pairKey(q.pair)));
  for(const {pair,keep} of answers.partialDuplicates??[]){
    const key=pairKey(pair);
    if(!partialPairs.has(key)||partialChoices.has(key)||!['once','both'].includes(keep))return 'invalid' as const;
    partialChoices.set(key,keep);
  }
  const requested = new Set(questions.duplicates.map(q => pairKey(q.pair)));
  const choices = new Map<string,string>();
  for (const {pair, keep} of answers.documents ?? []) {
    const key = pairKey(pair);
    if (!requested.has(key) || choices.has(key) || keep !== 'both' && !pair.includes(keep)) return 'invalid' as const;
    choices.set(key, keep);
  }
  if (choices.size !== requested.size) return 'missing' as const;
  for (const {pair} of questions.duplicates) {
    const keep = choices.get(pairKey(pair))!;
    if (keep !== 'both') omitted.set(pair.find(id => id !== keep)!,keep);
  }
  // A three-document group may contain a chain. The recorded ID always names an actually kept document.
  for (const [id, into] of omitted) {
    let at = into;
    const seen = new Set([id]);
    while (omitted.has(at)) { if (seen.has(at)) return 'invalid' as const; seen.add(at); at = omitted.get(at)!; }
    omitted.set(id, at);
  }
  if (answers.pendingFolders !== undefined && !['match','keep-without'].includes(answers.pendingFolders)) return 'invalid' as const;
  const folders = new Map(text.folders.map(f => [f.id,f]));
  for (const {from,into} of answers.mergeFolders ?? []) {
    const a = folders.get(from), b = folders.get(into);
    if (!a || !b || from === into || [from,into].includes(unfiled) || merges.has(from) || folderKey(a.title) !== folderKey(b.title)) return 'invalid' as const;
    merges.set(from,into);
  }
  if ([...merges.values()].some(id => merges.has(id))) return 'invalid' as const;
  // A folder merge must not turn a hierarchy into a cycle.
  for (const folder of text.folders) if (!merges.has(folder.id)) {
    const seen = new Set([folder.id]);
    let parent = folder.parentId;
    while (parent !== null) {
      parent = merges.get(parent) ?? parent;
      if (seen.has(parent)) return 'invalid' as const;
      seen.add(parent); parent = folders.get(parent)!.parentId;
    }
  }
  return {omitted, merges,partialChoices};
}
