import {consentRefusal} from '@/lib/flow/task-unit/server/consent-handler';
import { createAlphaMediaHandler } from '@/lib/flow/integrated-poc/alpha-server/media-handler';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
async function media(request:Request) {
  const refused=await consentRefusal(process.env,request);
  return refused??createAlphaMediaHandler(process.env)(request);
}
export {media as GET, media as POST, media as DELETE};
