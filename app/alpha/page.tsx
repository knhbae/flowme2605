import React from 'react';
import type { Metadata, Viewport } from 'next';
import { AlphaAuthPanel } from '@/components/flow/integrated-poc/AlphaAuthPanel';
import { readAlphaAuthConfig } from '@/lib/flow/integrated-poc/alpha-auth/config';
import { readAlphaBuildId } from '@/lib/flow/integrated-poc/alpha-server/build-id';

export const dynamic = 'force-dynamic';
// N9: Android Chrome's 홈 화면에 추가 opens /alpha as an app. Manifest and icons only; no service worker.
// UX C8 (11/6): the tab and home screen say FlowMe and what it is; iPhone's 홈 화면에 추가 gets a 180px icon.
const metadata: Metadata = { title: 'FlowMe', description: '할 일과 메모를 한곳에 쓰고, 다른 사람의 Flow를 내 계획으로 가져옵니다.',
  robots: { index: false, follow: false }, manifest: '/alpha/manifest.webmanifest',
  icons: { icon: '/icon.svg', apple: { url: '/alpha/apple-touch-icon.png', sizes: '180x180' } }, appleWebApp: { title: 'FlowMe' } };
// W-VER-01 (11/11): the HTML names the build it came from; the screen compares it with the server's later.
export function generateMetadata(): Metadata {
  const build = readAlphaBuildId();
  return build ? { ...metadata, other: { 'flowme-build': build } } : metadata;
}
// Write polish G (11/7): the page color, so the status bar runs into the title row (Android draws its icons dark on it).
// F6-B1 (11/9): paper, as the screens are now.
export const viewport: Viewport = { themeColor: '#fbfaf7' };
export default async function AlphaPage() {
  // 11/23 the old screen is closed (FLOWME_ALPHA_OLD_SCREEN=closed). The middleware already sends /alpha/old away; this
  // covers any other way into the old page. The redirect lands on the new screen, which shows the one-line notice.
  if(process.env.FLOWME_ALPHA_TU==='enabled'&&process.env.FLOWME_ALPHA_OLD_SCREEN==='closed')(await import('next/navigation')).redirect('/alpha?old=closed');
  if(process.env.FLOWME_ALPHA_TU==='enabled'&&process.env.FLOWME_ALPHA_TU_LEGACY_CLOSE==='approved'){
    const {headers}=await import('next/headers'),{legacyCloseActive}=await import('@/lib/flow/task-unit/legacy-close/gate');
    if(await legacyCloseActive(process.env,await headers()))(await import('next/navigation')).redirect('/alpha/legacy');
  }
  return <AlphaAuthPanel config={readAlphaAuthConfig(process.env)} appWriting nativeAuthoringEnabled={process.env.FLOWME_ALPHA_NATIVE_AUTHORING_UI==='enabled'} readProbe={process.env.FLOWME_ALPHA_READ_PROBE==='v2'} privacyContact={process.env.FLOWME_ALPHA_PRIVACY_CONTACT} />;
}
