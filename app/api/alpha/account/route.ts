import {consentRefusal} from '@/lib/flow/task-unit/server/consent-handler';
import { createAlphaWritingRoute } from '@/lib/flow/integrated-poc/alpha-server/writing-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: Request): Promise<Response> {
  if (process.env.FLOWME_ALPHA_TU !== 'enabled') return new Response(null, { status: 204, headers: { 'Cache-Control': 'private, no-store' } });
  const { accountEntry } = await import('@/lib/flow/task-unit/server/account-entry');
  return accountEntry(request, process.env);
}
export async function POST(request: Request): Promise<Response> {
  const refused=await consentRefusal(process.env,request);
  if(refused)return refused;
  return createAlphaWritingRoute(process.env)(request);
}
