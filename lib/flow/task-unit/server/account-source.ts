const marker={kind:'author-deleted',label:'작성자가 지운 Flow'} as const;
export const erasedSource=()=>({...marker});
export function authoredImport(row:unknown,ids:ReadonlySet<string>):boolean{
  const f=(row as {flow_ref?:{flow?:{flowId?:unknown}}}|null)?.flow_ref?.flow?.flowId;
  return typeof f==='string'&&ids.has(f);
}
// A returned migration can hold a frozen native copy from a prior epoch. Only replace publication metadata.
export function eraseArchivedSources(discarded:unknown,ids:ReadonlySet<string>):unknown{
  if(!discarded||typeof discarded!=='object'||!('rows' in discarded)||!discarded.rows||typeof discarded.rows!=='object')return discarded;
  const rows=discarded.rows as Record<string,unknown>;
  if(!Array.isArray(rows.imports))return discarded;
  const matches=rows.imports.filter(i=>authoredImport(i,ids));
  if(!matches.length)return discarded;
  const folderIds=new Set(matches.map(i=>i.folder_id));
  return {...discarded,rows:{...rows,imports:rows.imports.map(i=>matches.includes(i)?{...i,flow_ref:erasedSource(),items:[],paused_at:null,push_choice:null}:i),
    ...(Array.isArray(rows.folders)?{folders:rows.folders.map(f=>folderIds.has(f.id)?{...f,source:erasedSource(),ext:{...f.ext,flow_paused_at:null}}:f)}:{})}};
}
