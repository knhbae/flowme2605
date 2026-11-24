import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { readAlphaAuthConfig } from '@/lib/flow/integrated-poc/alpha-auth/config';
import catalog from '@/lib/flow/task-unit/authoring/catalog-v62.json';
import type { CatalogItem } from '@/lib/flow/task-unit/authoring/catalog';
import { exampleInfo } from '@/lib/flow/task-unit/flow/public-examples';
import { PublicExample } from '@/components/flow/task-unit/flow-public/PublicExample';
import { publicExampleRoute, type TakeParams } from '@/components/flow/task-unit/flow-public/route';

// 공개 Flow v4.2 on FlowMe's own examples: a development-only page (memory backend, not hosted; 11/24 총괄). Only the one
// example's text and words reach the browser, not the catalog.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '공개 Flow 예시 · FlowMe', robots: { index: false, follow: false }, referrer: 'no-referrer' };

const items = catalog as CatalogItem[];
const seoulToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export default async function PublicExamplePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<TakeParams> }) {
  const { id } = await params;
  const route = publicExampleRoute(process.env, id, await searchParams, (x) => items.some((item) => item.id === x));
  if (!route) notFound();
  const item = items.find((x) => x.id === route.id)!;
  return <PublicExample key={item.id} text={item.text} info={exampleInfo(item, route.tried)} config={readAlphaAuthConfig(process.env)}
    today={seoulToday()} initialAnchor={route.anchor} />;
}
