import type { TuFolder, TuTask, TuUnit } from '../model/types';
import { ownDated } from './subtask-own';

export type DailyTarget = {kind:'task'|'folder'|'repeat';id:string;day:string|null;unit:TuUnit;folderId:string|null};
export type SearchHit = {target:DailyTarget;title:string;detail:string;finished:boolean;skipped?:boolean};

/** Where a task row lives: an own-dated subtask on its own day/period, else its top task's place (keeping task id & root folder). */
export function taskDailyTarget(
  task: Pick<TuTask, 'id' | 'parent_id' | 'do_unit' | 'do_date'>,
  root: Pick<TuTask, 'do_unit' | 'do_date' | 'folder_id'>,
): DailyTarget {
  const own = ownDated(task);
  return {
    kind: 'task',
    id: task.id,
    day: own ? task.do_date : root.do_date,
    unit: own ? task.do_unit : root.do_unit,
    folderId: root.folder_id,
  };
}

const leads='ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const vowels='ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
const tails=' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ';
const compound:Record<string,string>={ㄳ:'ㄱㅅ',ㄵ:'ㄴㅈ',ㄶ:'ㄴㅎ',ㄺ:'ㄹㄱ',ㄻ:'ㄹㅁ',ㄼ:'ㄹㅂ',ㄽ:'ㄹㅅ',ㄾ:'ㄹㅌ',ㄿ:'ㄹㅍ',ㅀ:'ㄹㅎ',ㅄ:'ㅂㅅ',
  ㅘ:'ㅗㅏ',ㅙ:'ㅗㅐ',ㅚ:'ㅗㅣ',ㅝ:'ㅜㅓ',ㅞ:'ㅜㅔ',ㅟ:'ㅜㅣ',ㅢ:'ㅡㅣ'};
function jamo(character:string):string {
  const code=character.codePointAt(0)!;
  if(code>=0xac00 && code<=0xd7a3){
    const index=code-0xac00,tail=tails[index%28],vowel=vowels[Math.floor(index/28)%21];
    return leads[Math.floor(index/588)]+(compound[vowel]??vowel)+(index%28?(compound[tail]??tail):'');
  }
  const modern=code>=0x1100 && code<=0x1112?leads[code-0x1100]:
    code>=0x1161 && code<=0x1175?vowels[code-0x1161]:code>=0x11a8 && code<=0x11c2?tails[code-0x11a7]:character;
  return compound[modern]??modern;
}
function prepare(text:string) {return Array.from(text.normalize('NFC').toLowerCase().trim().replace(/\s+/gu,' '));}
/** A text decomposed once for repeated searches: its letters as jamo and where each source letter starts. */
export type SearchText = {full:string;starts:readonly number[]};
export function searchText(text:string):SearchText {
  const chunks=prepare(text).map(jamo),starts:number[]=[];
  let offset=0;
  for(const chunk of chunks){starts.push(offset);offset+=chunk.length;}
  return {full:chunks.join(''),starts};
}
export function searchNeedle(query:string):string {return prepare(query).map(jamo).join('');}
export function matchSearchText(needle:string,text:SearchText):boolean {
  // Start at a source letter. A vowel or final consonant inside another syllable is not a word start.
  if(!needle || text.full.indexOf(needle)<0)return false;
  for(const offset of text.starts)if(text.full.startsWith(needle,offset))return true;
  return false;
}
export function searchMatcher(query:string) {
  const needle=searchNeedle(query);
  return (text:string)=>!!needle && matchSearchText(needle,searchText(text));
}
export function searchRows(tasks:readonly TuTask[],folders:readonly TuFolder[],query:string):SearchHit[] {
  if(!query.trim())return [];
  const match=searchMatcher(query),byId=new Map(tasks.map(row=>[row.id,row]));
  const names=new Map(folders.filter(row=>!row.deleted_at).map(row=>[row.id,row.title]));
  const hits:SearchHit[]=[];
  for(const task of tasks){
    if(task.deleted_at)continue;
    const titleHit=match(task.title),memoHit=!!task.memo && match(task.memo);
    if(!titleHit && !memoHit)continue;
    let root:TuTask|undefined=task;
    const seen=new Set<string>();
    while(root?.parent_id && !root.deleted_at && !seen.has(root.id)){seen.add(root.id);root=byId.get(root.parent_id);}
    if(!root || root.deleted_at || root.parent_id)continue;
    hits.push({target:taskDailyTarget(task,root),
      title:task.title,detail:memoHit && !titleHit?task.memo!:task.parent_id?'하위 할 일 · '+root.title:names.get(root.folder_id??'')??'',finished:task.status==='done',skipped:task.status==='skipped'});
  }
  hits.sort((a,b)=>Number(a.finished)-Number(b.finished)||(a.target.day??'9999').localeCompare(b.target.day??'9999'));
  for(const folder of folders)if(!folder.deleted_at && match(folder.title))hits.push({
    target:{kind:'folder',id:folder.id,day:null,unit:'none',folderId:folder.id},title:folder.title,detail:'폴더',finished:false});
  return hits;
}
