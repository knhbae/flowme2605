import { createMigrationHandler } from '@/lib/flow/task-unit/server/migration-handler';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export function POST(request:Request){return createMigrationHandler(process.env)(request);}
