import { useEffect,useRef,useState } from 'react';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { TU_MEMO_LIMIT } from '../../../../lib/flow/task-unit/model/limits';

type Memo={id:string;body:string;seq:number};
type Draft={body:string;base:number};
function readDraft(key:string):Draft|null{
  try{
    const raw=localStorage.getItem(key);if(!raw)return null;
    const saved:unknown=JSON.parse(raw);
    if(saved && typeof saved==='object' && 'body' in saved && typeof saved.body==='string' &&
       'base' in saved && typeof saved.base==='number' && Number.isSafeInteger(saved.base))return {body:saved.body,base:saved.base};
  }catch{/* The open field still contains its text. */}
  return null;
}
export function DayMemo({row,owner,store}:{row:Memo;owner:string;store:TuStore}){
  const key='flowme:tu:day-memo:'+owner+':'+store.deviceId+':'+row.id;
  const initial=useRef<Draft|null>(null);
  const [draft,setDraft]=useState<Draft|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const compose=useRef(false);
  useEffect(()=>{const found=readDraft(key);if(found && found.body!==row.body){initial.current=found;setDraft(found);}},[key]);
  useEffect(()=>{
    if(!draft)return;
    const confirm=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};
    window.addEventListener('beforeunload',confirm);return()=>window.removeEventListener('beforeunload',confirm);
  },[!!draft]);
  function input(body:string){
    const next={body,base:initial.current?.base??row.seq};initial.current=next;setDraft(next);
    try{localStorage.setItem(key,JSON.stringify(next));setError('');}
    catch{setError('이 기기에 임시 저장하지 못했습니다. 이 화면에서 저장해 주세요.');}
  }
  function clear(sent:Draft){
    if(initial.current!==sent)return;
    const saved=readDraft(key);
    if(saved?.body===sent.body && saved.base===sent.base)try{localStorage.removeItem(key);}catch{/* Duplicate recovery copy is safe. */}
    initial.current=null;setDraft(null);
  }
  async function save(){
    const sent=initial.current;if(!sent || busy || compose.current || store.readOnly)return;
    if(sent.body.length>TU_MEMO_LIMIT){setError('메모를 저장하려면 '+TU_MEMO_LIMIT.toLocaleString('ko-KR')+'자 이내로 줄여 주세요.');return;}
    setBusy(true);
    try{await store.updateDayMemo(row.id,sent.body,sent.base);clear(sent);setError('');}
    catch{setError('메모를 저장하지 못했습니다. 입력은 이곳에 남아 있습니다.');}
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
