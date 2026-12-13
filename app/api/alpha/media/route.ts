import {consentRefusal} from '@/lib/flow/task-unit/server/consent-handler';
import { createAlphaMediaHandler } from '@/lib/flow/integrated-poc/alpha-server/media-handler';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: Request): Promise<Response> { return createAlphaMediaHandler(process.env)(request); }
export async function POST(request: Request): Promise<Response> {
  const refused=await consentRefusal(process.env,request);
  if(refused)return refused;
  return createAlphaMediaHandler(process.env)(request); }
export async function DELETE(request: Request): Promise<Response> {
  const refused=await consentRefusal(process.env,request);
  if(refused)return refused;
  return createAlphaMediaHandler(process.env)(request); }
