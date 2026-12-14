import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { TuApp } from '@/components/flow/task-unit/TuApp';
import { readTuReadGate, seriesWriteOpen } from '@/lib/flow/task-unit/server/read-gate';
import { TU_READ_LEVEL } from '@/lib/flow/task-unit/model/wire';
// G-02: the dev-only bench through its lazy wrapper (not on the /alpha first load).
import TuBench from '@/components/flow/task-unit/line/bench-lazy';
import { readAlphaAuthConfig } from '@/lib/flow/integrated-poc/alpha-auth/config';
import { allowsPublicFixture, approvedPublicRoute } from '@/components/flow/task-unit/flow-public/route';
import { allowsBenchHeaders } from './bench-request';
import { OldScreenProvider } from '@/components/flow/task-unit/old-screen';
import { oldScreenClosed } from '@/lib/flow/task-unit/alpha-routes';

export const dynamic = 'force-dynamic';
// 폰 글자 크기 1단계 (12/8): Android Chrome (146+) puts the phone's text size into 1rem only with <meta name="text-scale">.
// The Today list's text is in rem (16px = 1rem, the same at 100%); px text elsewhere keeps its size until 2단계.
export const metadata: Metadata = {title:'오늘 · FlowMe', robots:{index:false,follow:false},manifest:'/alpha/manifest.webmanifest',
  icons:{icon:'/icon.svg',apple:{url:'/alpha/apple-touch-icon.png',sizes:'180x180'}},appleWebApp:{title:'FlowMe'},
  other:{'text-scale':'scale'}};
export const viewport: Viewport = { themeColor: '#fbfaf7' };

export default async function TuPage({searchParams}: {searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  if (process.env.FLOWME_ALPHA_TU !== 'enabled') notFound();
  const {bench,migration,legacyRead} = await searchParams;
  if (legacyRead === '1') {
    const {legacyCloseActive} = await import('@/lib/flow/task-unit/legacy-close/gate');
    if (!await legacyCloseActive(process.env, await headers())) notFound();
    const {LegacyReader} = await import('@/components/flow/task-unit/legacy-close/LegacyReader');
    return <LegacyReader config={readAlphaAuthConfig(process.env)} />;
  }
  if (typeof bench === 'string' && ['300','600','1000'].includes(bench) &&
      ['development','test'].includes(process.env.FLOWME_ALPHA_STAGE ?? '') &&
      !process.env.FLOWME_ALPHA_HOSTING && process.env.VERCEL_ENV !== 'production') {
    if (allowsBenchHeaders(await headers())) return <TuBench count={Number(bench)} />;
  }
  return <OldScreenProvider closed={oldScreenClosed(process.env)}>
    <TuApp config={readAlphaAuthConfig(process.env)} migration={migration==='1'} accountDeletion={process.env.FLOWME_ALPHA_TU_ACCOUNT_DELETE==='enabled'} flows={process.env.FLOWME_ALPHA_TU_PUBLIC==='enabled'} publicShareBase={approvedPublicRoute(process.env)?'/f':'/alpha/f'}
      seriesWrite={seriesWriteOpen(readTuReadGate(process.env), TU_READ_LEVEL)}
      flowLinks={approvedPublicRoute(process.env)||allowsPublicFixture(process.env)} flowListing={process.env.FLOWME_ALPHA_TU_PUBLIC_LISTING==='enabled'}/>
  </OldScreenProvider>;
}
