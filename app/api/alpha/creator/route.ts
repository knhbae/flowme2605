import {consentRefusal} from '@/lib/flow/task-unit/server/consent-handler';
import { createAlphaCreatorCommandHandler } from '@/lib/flow/integrated-poc/alpha-server/creator-command-handler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function POST(request: Request): Promise<Response> {
  const refused=await consentRefusal(process.env,request);
  if(refused)return refused;
  return createAlphaCreatorCommandHandler(process.env)(request);
}
