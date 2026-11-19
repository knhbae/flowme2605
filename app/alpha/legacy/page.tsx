import {headers} from 'next/headers';
import {notFound} from 'next/navigation';
import {readAlphaAuthConfig} from '@/lib/flow/integrated-poc/alpha-auth/config';
import {legacyCloseActive} from '@/lib/flow/task-unit/legacy-close/gate';
import {LegacyReader} from '@/components/flow/task-unit/legacy-close/LegacyReader';
export const dynamic='force-dynamic';
export default async function LegacyPage(){
  if(!await legacyCloseActive(process.env,await headers()))notFound();
  return <LegacyReader config={readAlphaAuthConfig(process.env)} />;
}
