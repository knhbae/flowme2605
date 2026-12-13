import { createTuTasksHandler } from '@/lib/flow/task-unit/server/tasks-handler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  return createTuTasksHandler(process.env, fetch, 'repeat-scope')(request);
}
