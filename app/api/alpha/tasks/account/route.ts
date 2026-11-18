import {createAccountHandler} from '@/lib/flow/task-unit/server/account-handler';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export function POST(request:Request){return createAccountHandler(process.env)(request);}
