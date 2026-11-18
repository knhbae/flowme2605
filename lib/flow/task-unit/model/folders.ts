import type { TuDecision, TuDecisionContext } from './conflict';
import type { TuFolderOp, TuFolderPatch } from './ops';
import type { TuFolder, TuJsonObject, TuMark, TuTask } from './types';

export const normalizedFolderTitle=(title:string)=>title.normalize('NFC').trim().replace(/\s+/gu,' ').toLowerCase();
export function folderField(folder:TuFolder,key:keyof TuFolderPatch){
  return key==='memo' ? (typeof folder.ext.memo==='string' ? folder.ext.memo : null) : folder[key];
}
const keys=(patch:TuFolderPatch)=>Object.keys(patch) as (keyof TuFolderPatch)[];
const group=(field:keyof TuFolderPatch)=>field==='sort_key'?'order':field;
function propertyMarks(folder:TuFolder):Record<string,TuMark>{
  const raw=folder.ext.folderMarks;
  if(!raw || typeof raw!=='object' || Array.isArray(raw))return {};
  return Object.fromEntries(Object.entries(raw).filter(([,m])=>m && typeof m==='object' && !Array.isArray(m) &&
    typeof m.s==='number' && typeof m.t==='number' && typeof m.d==='string')) as Record<string,TuMark>;
}

export function decideFolder(op:TuFolderOp, mark:TuMark, stamp:string, ctx:TuDecisionContext):TuDecision {
  const old=ctx.getFolder?.(op.id);
  const update={seq:mark.s,updated_at:stamp};
  const patch=op.kind==='folder.put'?op.row:op.kind==='folder.set'?op.value:undefined;
  if(op.kind==='folder.put'){
    if(!/^folder-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(op.id))return {result:'rejected',reason:'id'};
    if(old)return {result:'rejected',reason:'exists'};
    if((ctx.folderCount??0)>=1_000)return {result:'rejected',reason:'limit'};
  } else if(!old)return {result:'rejected',reason:'folder-missing'};
  if(patch?.title && (!old||normalizedFolderTitle(old.title)!==normalizedFolderTitle(patch.title)) &&
      Array.from(ctx.folders?.()??[]).some(f=>f.id!==op.id && !f.deleted_at && normalizedFolderTitle(f.title)===normalizedFolderTitle(patch.title!))){
    return {result:'rejected',reason:'folder-name'};
  }
  if(op.kind==='folder.put'||op.kind==='folder.set'){
    const folder:TuFolder=old??{id:op.id,title:'',sort_key:'',parent_id:null,color:null,icon:null,end_date:null,pinned:false,
      closed_on:null,source:null,ext:{},groups:{},created_at:stamp,deleted_at:null,delete_batch:null,...update};
    const changed=op.kind==='folder.put'?keys(patch!):keys(patch!).filter(k=>folderField(folder,k)!==patch![k]);
    const extra=propertyMarks(folder);
    const prior:Record<string,TuMark|undefined>={...folder.groups,...extra};
    if(op.kind==='folder.set' && !changed.length && !folder.deleted_at)return {result:'noop'};
    if(op.kind==='folder.set' && changed.some(k=>{const m=prior[group(k)];return m && m.s>op.base && m.d!==mark.d && m.t>mark.t;}))return {result:'kept-other'};
    const {memo,...columns}=patch!;
    const groups={...folder.groups};
    for(const key of changed){
      const g=group(key);
      if(g==='title'||g==='order'||g==='memo')groups[g]=mark;else extra[g]=mark;
    }
    const ext:TuJsonObject={...folder.ext,...(memo===undefined?{}:{memo})};
    if(Object.keys(extra).length)ext.folderMarks=extra;
    const members=folder.deleted_at?decideFolder({...op,kind:'folder.restore'},mark,stamp,ctx).ancestors:undefined;
    return {result:folder.deleted_at?'revived':'applied',ancestors:members,folder:{...folder,...columns,...update,groups,
      ext,deleted_at:null,delete_batch:null}};
  }
  const folder=old!;
  const affected:TuTask[]=[];
  if(op.kind==='folder.delete'){
    if(folder.deleted_at)return {result:'noop'};
    if(Object.values({...folder.groups,...propertyMarks(folder)}).some(m=>m.s>op.base && m.d!==mark.d))return {result:'kept-other'};
    const active=Array.from(ctx.tasks?.()??[]).filter(t=>!t.deleted_at);
    const members=active.filter(t=>t.folder_id===folder.id);
    if(op.withTasks){
      const children=new Map<string,TuTask[]>();
      for(const t of active)if(t.parent_id && t.folder_id===null){
        const list=children.get(t.parent_id)??[];list.push(t);children.set(t.parent_id,list);
      }
      for(const task of members)members.push(...(children.get(task.id)??[]));
    }
    for(const task of members){
      if(op.withTasks && Object.values(task.groups).some(m=>m.s>op.base && m.d!==mark.d))return {result:'kept-other'};
      const membership=task.groups.folder;
      if(membership && membership.s>op.base && membership.d!==mark.d)return {result:'kept-other'};
      affected.push(op.withTasks?{...task,...update,deleted_at:stamp,delete_batch:op.deleteBatch,ext:{...task.ext,deletedFolder:folder.id}}:
        {...task,...update,folder_id:null,groups:{...task.groups,folder:mark},ext:{...task.ext,
          detachedFolder:{id:folder.id,batch:op.deleteBatch,seq:mark.s}}});
    }
    return {result:'applied',folder:{...folder,...update,deleted_at:stamp,delete_batch:op.deleteBatch},ancestors:affected};
  }
  if(!folder.deleted_at || (op.deleteBatch && op.deleteBatch!==folder.delete_batch))return {result:'noop'};
  for(const task of ctx.tasks?.()??[]){
    if(task.ext.deletedFolder===folder.id && task.deleted_at && task.delete_batch===folder.delete_batch){
      const {deletedFolder:_,...ext}=task.ext;
      affected.push({...task,...update,ext,deleted_at:null,delete_batch:null});
      continue;
    }
    const {detachedFolder,...ext}=task.ext;
    if(task.folder_id===null && !task.deleted_at && detachedFolder && typeof detachedFolder==='object' && !Array.isArray(detachedFolder)
        && detachedFolder.id===folder.id && detachedFolder.batch===folder.delete_batch && detachedFolder.seq===task.groups.folder?.s)
      affected.push({...task,...update,folder_id:folder.id,ext,groups:{...task.groups,folder:mark}});
  }
  return {result:'applied',folder:{...folder,...update,deleted_at:null,delete_batch:null},ancestors:affected};
}
