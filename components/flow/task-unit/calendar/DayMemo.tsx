import { useEffect,useRef,useState,useSyncExternalStore } from 'react';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';

type Memo={id:string;body:string;seq:number};
export function DayMemo({row,store}:{row:Memo;owner:string;store:TuStore}){
  const drafts=useSyncExternalStore(store.subscribeStatus,store.getDayMemoDrafts,store.getDayMemoDrafts);
  const draft=drafts.find(item=>item.id===row.id);
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  const compose=useRef(false);
  useEffect(()=>{
    if(!draft)return;
    const confirm=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};
    window.addEventListener('beforeunload',confirm);return()=>window.removeEventListener('beforeunload',confirm);
  },[!!draft]);
  function input(body:string){
    try{store.editDayMemoDraft(row.id,body,row.seq);setError('');}
    catch(error){setError(error instanceof Error?error.message:'이 기기에 임시 저장하지 못했습니다.');}
  }
  async function save(){
    if(!draft || busy || compose.current || store.readOnly)return;
    setBusy(true);
    try{await store.saveDayMemoDraft(row.id);setError('');}
    catch(error){setError(error instanceof RangeError?error.message:'메모를 저장하지 못했습니다. 입력은 이곳에 남아 있습니다.');}
    finally{setBusy(false);}
  }
  return <div data-tu-day-memo={row.id}>
    <label>그날의 메모<textarea value={draft?.body??row.body} readOnly={store.readOnly} rows={2}
      onCompositionStart={()=>{compose.current=true;}} onCompositionEnd={()=>{compose.current=false;}}
      onChange={event=>input(event.target.value)}/></label>
    {draft&&<button type="button" disabled={busy||store.readOnly} onClick={()=>void save()}>메모 저장</button>}
    <button type="button" disabled={!!draft||busy||store.readOnly} onClick={()=>void store.deleteDayMemo(row.id).catch(()=>setError('메모를 지우지 못했습니다.'))}>메모 지우기</button>
    {error&&<p role="alert">{error}</p>}
  </div>;
}
