import {createFlowHandler} from '@/lib/flow/task-unit/server/flow-handler';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export function POST(request:Request){return createFlowHandler(process.env)(request);}
