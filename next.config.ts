import type { NextConfig } from 'next';
import path from 'node:path';
const nextConfig: NextConfig = {
  experimental: {
    webpackMemoryOptimizations: true,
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
};
export default nextConfig;
