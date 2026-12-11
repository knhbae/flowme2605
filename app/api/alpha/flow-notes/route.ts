import {createFlowNotesHandler} from '@/lib/flow/task-unit/server/flow-notes-handler';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export function POST(request:Request){return createFlowNotesHandler(process.env)(request);}
