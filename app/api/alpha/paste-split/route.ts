import {createPasteSplitHandler} from '@/lib/flow/task-unit/server/split-ai-handler';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export function POST(request:Request){return createPasteSplitHandler(process.env)(request);}
