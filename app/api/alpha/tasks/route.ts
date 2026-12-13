import { consentRefusal } from '@/lib/flow/task-unit/server/consent-handler';
import { createTuTasksHandler } from '@/lib/flow/task-unit/server/tasks-handler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  return createTuTasksHandler(process.env)(request);
}

// A tab loaded before a switch must check with the live server before uploading a batch.
// No batch, DB dependency or session round trip when OFF. POST always checks independently.
export async function HEAD(request: Request): Promise<Response> {
  const refused = await consentRefusal(process.env, request);
  return new Response(null, {status:refused?.status ?? 204, headers:{'Cache-Control':'private, no-store'}});
}
