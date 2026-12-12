import type { NextConfig } from 'next';
import path from 'node:path';
const nextConfig: NextConfig = {
  // 첫 판 QA guard (총괄 12/12): decided where the build runs and written into server and browser code alike, so
  // NEXT_PUBLIC_FLOWME_FIRST_CUT_QA=on is ignored on Vercel (VERCEL, VERCEL_ENV) or a production stage, whatever else is set.
  env: {
    FLOWME_FIRST_CUT_QA_DENY: process.env.VERCEL || process.env.VERCEL_ENV || process.env.FLOWME_ALPHA_STAGE === 'production' ? '1' : '',
  },
  experimental: {
    webpackMemoryOptimizations: true,
  },
  // Vercel: the catalog pack is a server-only file read at runtime (never under public/).
  outputFileTracingIncludes: {
    '/api/alpha/catalog': ['./server-data/catalog-library-pack.v1.json'],
    '/api/alpha/creator': ['./server-data/catalog-library-pack.v1.json'],
  },
  // 바깥 연결 1단계: link-preview scrapers get the metadata in the first HTML instead of streamed later. Next's default
  // list plus KakaoTalk's scraper and Telegram, so a shared /f/<id> link shows its own title and picture.
  htmlLimitedBots: /[\w-]+-Google|Google-[\w-]+|Chrome-Lighthouse|Slurp|DuckDuckBot|baiduspider|yandex|sogou|bitlybot|tumblr|vkShare|quora link preview|redditbot|ia_archiver|Bingbot|BingPreview|applebot|facebookexternalhit|facebookcatalog|Twitterbot|LinkedInBot|Slackbot|Discordbot|WhatsApp|SkypeUriPreview|Yeti|googleweblight|kakaotalk-scrap|TelegramBot/i,
  typescript: {
    tsconfigPath: './tsconfig.next.json',
  },
  webpack(config, {isServer}) {
    const root = config.context;
    const entry = path.resolve(root, 'components/flow/task-unit/migration/migration.worker.ts');
    config.module.rules.unshift({
      resource: (file:string) => file === entry,
      resourceQuery: /^\?tu-standalone$/,
      type: 'asset/resource',
      use: [{loader:path.resolve(root, 'scripts/alpha/tu-worker-loader.cjs')}],
      generator: {filename:'static/workers/tu-work.[contenthash:16].js',emit:!isServer},
    });
    return config;
  },
  async redirects() {
    return [
      {
        source: '/favicon.ico',
        destination: '/icon.svg',
        permanent: false,
      },
    ];
  },
  async rewrites() {
    const has = [{type:'header' as const,key:'x-flowme-workspace-route',value:'enabled'}];
    return {beforeFiles:[
      {source:'/alpha',destination:'/alpha/tu',has},
      {source:'/alpha/old',destination:'/alpha',has},
      {source:'/alpha/migration',destination:'/alpha/tu?migration=1',has},
      {source:'/alpha/settings',destination:'/alpha/tu',has},
    ],afterFiles:[],fallback:[]};
  },
};
export default nextConfig;
