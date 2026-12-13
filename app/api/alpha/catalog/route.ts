import {consentRefusal} from '@/lib/flow/task-unit/server/consent-handler';
import { createAlphaCatalogHandler } from '@/lib/flow/integrated-poc/alpha-server/catalog-handler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: Request): Promise<Response> {
  const refused=await consentRefusal(process.env,request);
  if(refused)return refused;
  return createAlphaCatalogHandler(process.env)(request);
}
