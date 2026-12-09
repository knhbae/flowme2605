import type { NextConfig } from 'next';
import path from 'node:path';
const nextConfig: NextConfig = {
  experimental: {
    webpackMemoryOptimizations: true,
  },
  // Vercel: the catalog pack is a server-only file read at runtime (never under public/).
  outputFileTracingIncludes: {
    '/api/alpha/catalog': ['./server-data/catalog-library-pack.v1.json'],
    '/api/alpha/creator': ['./server-data/catalog-library-pack.v1.json'],
  },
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
