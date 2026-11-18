import type { StorageSnapshot } from './work';
type Reader=Pick<Storage,'key'|'length'|'getItem'>;
const prefix='flow:poc:personal-workspace:v1:';
const tabKey=prefix+'alpha-m3:tab';

/** Workers cannot read Web Storage. Only copy this owner's exact legacy recovery keys. */
export function snapshotDevice(owner:string,local:Reader|null,session:Reader|null):StorageSnapshot{
  const encoded=encodeURIComponent(owner),keep=prefix+'alpha-ui-recovery-keep:v3:'+encoded+':';
  const ui=prefix+'alpha-ui-recovery:v1:'+encoded+':',m3=prefix+'alpha-m3:recovery:';
  const suffix=':'+encodeURIComponent(prefix+'alpha-m1:'+encoded);
  const snapshot:StorageSnapshot={local:local?[]:null,session:session?[]:null,complete:!!local&&!!session};
  function matching(storage:Reader,accept:(key:string)=>boolean,visit:(key:string)=>void){
    const length=storage.length;
    for(let i=0;i<length;i++){
      const key=storage.key(i);if(key===null){snapshot.complete=false;continue;}
      if(accept(key))visit(key);
    }
    if(storage.length!==length)snapshot.complete=false;
  }
  try{if(local)matching(local,k=>k.startsWith(keep),k=>{
    const raw=local.getItem(k);if(raw===null)snapshot.complete=false;else snapshot.local!.push([k,raw]);
  });}catch{snapshot.complete=false;}
  try{if(session){
    const slot=session.getItem(tabKey);
    if(slot!==null){
      snapshot.session!.push([tabKey,slot]);
      if(/^[A-Za-z0-9_-]{8,160}$/.test(slot))for(const key of [ui+slot,m3+slot+suffix]){
        const raw=session.getItem(key);if(raw!==null)snapshot.session!.push([key,raw]);
      }
    }else{
      // Orphans must be reported by key alone. Their contents have no verified tab.
      matching(session,k=>k.startsWith(ui)||k.startsWith(m3)&&k.endsWith(suffix),k=>snapshot.session!.push([k,'']));
    }
  }}catch{snapshot.complete=false;}
  return snapshot;
}
