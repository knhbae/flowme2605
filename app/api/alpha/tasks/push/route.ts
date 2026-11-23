import { createTuPushHandler } from '@/lib/flow/task-unit/server/push-handler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  return createTuPushHandler(process.env)(request);
}
