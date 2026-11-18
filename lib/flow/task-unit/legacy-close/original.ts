export type OriginalDocument={id:string;title:string;lines:{id:string;text:string}[]};
export type LegacyOriginal={raw:string;documents:OriginalDocument[];canPreview:boolean};
const record=(x:unknown):x is Record<string,unknown>=>x!==null&&typeof x==='object'&&!Array.isArray(x);
export function readOriginal(raw:string,owner:string):LegacyOriginal {
  const parsed:unknown=JSON.parse(raw);
  if(!record(parsed)||parsed.ownerId!==owner||!record(parsed.space))throw Error('invalid-owner');
  const text=parsed.space.text;
  if(!record(text)||text.version!==11||!Array.isArray(text.documents)||!Array.isArray(text.flows))return {raw,documents:[],canPreview:false};
  const docs=[...text.documents,...text.flows];
  const documents:OriginalDocument[]=[];
  for(const doc of docs){
    if(!record(doc)||typeof doc.id!=='string'||typeof doc.title!=='string'||!Array.isArray(doc.lines)||
      !doc.lines.every(line=>record(line)&&typeof line.id==='string'&&typeof line.text==='string'))return {raw,documents,canPreview:false};
    documents.push({id:doc.id,title:doc.title,lines:doc.lines.map(({id,text})=>({id,text}))});
  }
  return {raw,documents,canPreview:true};
}
export function originalText(doc:OriginalDocument){return doc.lines.map(l=>l.text).join('\n');}
