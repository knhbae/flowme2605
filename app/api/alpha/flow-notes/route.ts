import {createFlowNotesHandler,flowNotesEnabled} from '@/lib/flow/task-unit/server/flow-notes-handler';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export function GET(){
  return new Response(null,{status:flowNotesEnabled(process.env)?405:404,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
export function POST(request:Request){return createFlowNotesHandler(process.env)(request);}
