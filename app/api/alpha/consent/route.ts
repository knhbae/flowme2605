import {createConsentHandler} from '@/lib/flow/task-unit/server/consent-handler';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export function POST(request:Request) {
  return createConsentHandler(process.env)(request);
}
