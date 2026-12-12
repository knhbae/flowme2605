import {createFlowNotesHandler} from '@/lib/flow/task-unit/server/flow-notes-handler';
import {FLOW_NOTES_WRITE} from '@/lib/flow/task-unit/flow/loopa';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export function GET(){
  return new Response(null,{status:FLOW_NOTES_WRITE?405:404,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
export function POST(request:Request){return createFlowNotesHandler(process.env)(request);}
