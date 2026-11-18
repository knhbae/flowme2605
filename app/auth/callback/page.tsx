import React from 'react';
import type { Metadata } from 'next';
import { AlphaAuthPanel } from '@/components/flow/integrated-poc/AlphaAuthPanel';
import { readAlphaAuthConfig } from '@/lib/flow/integrated-poc/alpha-auth/config';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'FlowMe 로그인 확인', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default async function CallbackPage() {
  const config=readAlphaAuthConfig(process.env);
  if(process.env.FLOWME_ALPHA_TU==='enabled'&&process.env.FLOWME_ALPHA_TU_LEGACY_CLOSE==='approved'){
    const {headers}=await import('next/headers'),{legacyCloseActive}=await import('@/lib/flow/task-unit/legacy-close/gate');
    if(await legacyCloseActive(process.env,await headers())){
      const {LegacyCallback}=await import('@/components/flow/task-unit/legacy-close/LegacyCallback');
      return <LegacyCallback config={config}/>;
    }
  }
  return <AlphaAuthPanel config={config} callback appWriting privacyContact={process.env.FLOWME_ALPHA_PRIVACY_CONTACT} />;
}
