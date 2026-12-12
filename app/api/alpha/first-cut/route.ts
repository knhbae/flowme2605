import { createFirstCutHandler } from '@/lib/flow/task-unit/server/first-cut';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function POST(request: Request) {
  return createFirstCutHandler(process.env)(request);
}
