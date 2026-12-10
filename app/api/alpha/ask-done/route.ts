import {createAskDoneHandler} from '@/lib/flow/task-unit/server/ask-done-handler';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export function POST(request:Request){return createAskDoneHandler(process.env)(request);}
