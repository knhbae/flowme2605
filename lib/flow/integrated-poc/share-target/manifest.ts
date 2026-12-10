/**
 * The installed app's manifest (/alpha/manifest.webmanifest, served by app/alpha/manifest.webmanifest/route.ts).
 * It was public/alpha/manifest.webmanifest; it is built here so the share switch decides whether share_target is in it.
 * share_target: POST multipart (never GET: the shared words would ride in the address and the server log), title·text·url
 * only, no files (images wait for the 글자 읽기 decision, SHARE-ENTRY v1.1 6절).
 */
export const ALPHA_MANIFEST_PATH = '/alpha/manifest.webmanifest';
export const SHARE_ACTION = '/alpha/share';

const BASE = {
  name: 'FlowMe',
  short_name: 'FlowMe',
  lang: 'ko',
  start_url: '/alpha',
  scope: '/',
  display: 'standalone',
  background_color: '#1c2550',
  theme_color: '#fbfaf7',
  icons: [
    { src: '/alpha/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/alpha/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/alpha/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
} as const;

export const SHARE_TARGET = {
  action: SHARE_ACTION,
  method: 'POST',
  enctype: 'multipart/form-data',
  params: { title: 'title', text: 'text', url: 'url' },
} as const;

export type AlphaManifest = typeof BASE & { share_target?: typeof SHARE_TARGET };
export function alphaManifest(shareOn: boolean): AlphaManifest {
  return shareOn ? { ...BASE, share_target: SHARE_TARGET } : { ...BASE };
}
