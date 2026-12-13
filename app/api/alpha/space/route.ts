import {createSpaceHandler} from '@/lib/flow/integrated-poc/alpha-server/space-handler';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export function POST(request:Request){
  return createSpaceHandler(process.env)(request);
}
