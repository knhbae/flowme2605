import {createLegacyOriginalHandler} from '@/lib/flow/task-unit/legacy-close/handler';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export function POST(request:Request){return createLegacyOriginalHandler(process.env)(request);}
