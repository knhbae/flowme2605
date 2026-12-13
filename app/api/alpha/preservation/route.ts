import {consentRefusal} from '@/lib/flow/task-unit/server/consent-handler';
import { createAlphaPreservationHandler } from '@/lib/flow/integrated-poc/alpha-server/preservation-handler';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function POST(request: Request) {
  const refused=await consentRefusal(process.env,request);
  if(refused)return refused;
  return createAlphaPreservationHandler(process.env)(request); }
