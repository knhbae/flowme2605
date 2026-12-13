import {consentRefusal} from '@/lib/flow/task-unit/server/consent-handler';
import { createAlphaSocialCommandHandler } from '@/lib/flow/integrated-poc/alpha-server/social-command-handler';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(request:Request):Promise<Response>{
  const refused=await consentRefusal(process.env,request);
  if(refused)return refused;
  return createAlphaSocialCommandHandler(process.env)(request);}
