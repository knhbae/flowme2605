import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { TuApp } from '@/components/flow/task-unit/TuApp';
import TuBench from '@/components/flow/task-unit/line/bench';
import { readAlphaAuthConfig } from '@/lib/flow/integrated-poc/alpha-auth/config';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {title:'오늘 · FlowMe', robots:{index:false,follow:false}};

export default async function TuPage({searchParams}: {searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  if (process.env.FLOWME_ALPHA_TU !== 'enabled') notFound();
  const {bench} = await searchParams;
  if (typeof bench === 'string' && ['300','600','1000'].includes(bench) &&
      ['development','test'].includes(process.env.FLOWME_ALPHA_STAGE ?? '') &&
      !process.env.FLOWME_ALPHA_HOSTING && process.env.VERCEL_ENV !== 'production') {
    const request = await headers();
    const host = request.get('host') ?? '';
    if (/^(localhost|127\.0\.0\.1)(?::\d+)?$/.test(host) &&
        (!request.has('x-forwarded-host') || request.get('x-forwarded-host') === host) &&
        (!request.has('x-forwarded-proto') || request.get('x-forwarded-proto') === 'http') &&
        !request.has('forwarded')) return <TuBench count={Number(bench)} />;
  }
  return <TuApp config={readAlphaAuthConfig(process.env)} />;
}
