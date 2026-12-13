import {CONSENT_LOCKED,CONSENT_REQUIRED} from '../consent';
import {createMigrationHandler} from './migration-handler';

const headers={'Cache-Control':'private, no-store'};
const empty=(status:number)=>new Response(null,{status,headers});

/** Only the account's initial destination is returned to the old app. The existing
 * read handler verifies its origin, token, expected owner and live session. */
export async function accountEntry(request:Request,env:Record<string,string|undefined>,fetcher:typeof fetch=fetch){
  if(env.FLOWME_ALPHA_TU!=='enabled')return empty(204);
  const owner=request.headers.get('X-Flowme-Owner');
  if(!owner||!/^([a-f0-9]{8}-)(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(owner))return empty(401);
  const readHeaders=new Headers(request.headers);
  readHeaders.set('Content-Type','application/json');
  const infoRequest=new Request(request.url,{method:'POST',headers:readHeaders,body:JSON.stringify({kind:'info'})});
  const response=await createMigrationHandler(env,fetcher,undefined,{accountCheck:true})(infoRequest,owner);
  if(!response.ok)return response.status===CONSENT_LOCKED||response.status===CONSENT_REQUIRED?response:empty(response.status);
  const info=(await response.json()).value;
  if(!Number.isSafeInteger(info?.epoch)||info.epoch<0||!Number.isSafeInteger(info.cursor)||info.cursor<0||
    !(info.id===null||typeof info.id==='string'&&info.id.length>0))return empty(503);
  if(info.state==='returned')return empty(204);
  // Already-open old tabs only accept links beginning with "/alpha/". Keep their former URLs usable through the aliases.
  const current=request.headers.get('X-Flowme-Entry-Version')==='2',home=current?'/alpha':'/alpha/tu';
  if(info.state==='legacy'&&info.id===null)return Response.json({owner,...(current?{state:'legacy'}:{}),showWithEditor:true,heading:'새 화면으로 옮길 수 있어요',
    links:[{href:home+'/migration',label:'미리 보기'}]},{headers});
  if(info?.state!=='moved')return empty(503);
  return Response.json({owner,heading:'새 화면으로 옮긴 계정입니다',...(current?{state:'moved',archiveId:info.id}:{}),links:[
    {href:home,label:'새 화면 열기'},
    {href:info.id?home+'/migration?view=archive':home+'/original',label:'예전 글 보기'},
  ]},{headers});
}
