import { ALPHA_ENVIRONMENT_POLICY, validateAlphaDevelopmentEnvironment } from '../alpha-persistence/environment';

export function consentEnabled(env: Record<string, string | undefined>) {
  return ['on','enabled','1'].includes(env.CONSENT_GATE?.toLowerCase() ?? '');
}

export type AlphaAuthConfig = { consentGate?: true; stage: 'development' | 'test' | 'preview'; url: string; publishableKey: string; redirectUrl: string;
  hosting?: typeof ALPHA_ENVIRONMENT_POLICY.renderTrialHosting | typeof ALPHA_ENVIRONMENT_POLICY.cloudflareLaptopHosting
    | typeof ALPHA_ENVIRONMENT_POLICY.vercelHosting;
  tunnelOrigin?: string; capacity?: typeof ALPHA_ENVIRONMENT_POLICY.renderTrialCapacity };
export const ALPHA_AUTH_STORAGE_KEY = 'flow:poc:personal-workspace:v1:alpha-auth:session';
export const ALPHA_PRIVATE_BUCKET = 'flowme-alpha-private';

/** No defaults and no network at module/build time. A public deployment is not authorized by this flag:
 * on VERCEL_ENV=production it needs the explicit Vercel hosting value as well (set only in the Vercel project). */
export function readAlphaAuthConfig(env: Record<string, string | undefined>): AlphaAuthConfig | null {
  if (env.FLOWME_ALPHA_ENABLED !== 'development-only'
    || (env.VERCEL_ENV === 'production' && env.FLOWME_ALPHA_HOSTING !== ALPHA_ENVIRONMENT_POLICY.vercelHosting)) return null;
  const stage = env.FLOWME_ALPHA_STAGE, url = env.FLOWME_ALPHA_SUPABASE_URL;
  const publishableKey = env.FLOWME_ALPHA_PUBLISHABLE_KEY, redirectUrl = env.FLOWME_ALPHA_REDIRECT_URL, hosting = env.FLOWME_ALPHA_HOSTING;
  if (!publishableKey || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey) || !url || !redirectUrl) return null;
  const tunnelOrigin = env.FLOWME_ALPHA_TUNNEL_ORIGIN;
  // The laptop tunnel and Vercel serve the same public origin, so they share the tunnel-origin rules.
  const cloudflare = hosting === ALPHA_ENVIRONMENT_POLICY.cloudflareLaptopHosting || hosting === ALPHA_ENVIRONMENT_POLICY.vercelHosting;
  if (hosting !== undefined && hosting !== ALPHA_ENVIRONMENT_POLICY.renderTrialHosting && !cloudflare) return null;
  if (!cloudflare && tunnelOrigin !== undefined) return null;
  // Hosted trial uses the deployed DEV writer and explicit on-demand backups.
  // The unapplied checkpoint experiment must not become a hosting prerequisite.
  if (hosting && env.FLOWME_ALPHA_M3_CAPACITY !== ALPHA_ENVIRONMENT_POLICY.renderTrialCapacity) return null;
  if (!validateAlphaDevelopmentEnvironment({ stage, projectRef: env.FLOWME_ALPHA_PROJECT_REF,
    databaseUrl: url, authUrl: url, storageUrl: url, redirectUrl, ...(hosting ? { hosting } : {}),
    ...(cloudflare ? { tunnelOrigin } : {}) })) return null;
  return { ...(consentEnabled(env) ? {consentGate:true as const} : {}), stage: stage as AlphaAuthConfig['stage'], url, publishableKey, redirectUrl,
    ...(hosting ? { hosting: hosting as AlphaAuthConfig['hosting'], capacity: ALPHA_ENVIRONMENT_POLICY.renderTrialCapacity } : {}),
    ...(cloudflare ? { tunnelOrigin } : {}) };
}

export function isAlphaBrowserOrigin(config: AlphaAuthConfig, origin: string): boolean {
  return isAlphaAuthConfig(config) && new URL(config.redirectUrl).origin === origin;
}

export function isAlphaAuthConfig(config: AlphaAuthConfig): boolean {
  return readAlphaAuthConfig({ FLOWME_ALPHA_ENABLED: 'development-only', FLOWME_ALPHA_STAGE: config.stage,
    FLOWME_ALPHA_PROJECT_REF: ALPHA_ENVIRONMENT_POLICY.developmentProject, FLOWME_ALPHA_SUPABASE_URL: config.url,
    FLOWME_ALPHA_PUBLISHABLE_KEY: config.publishableKey, FLOWME_ALPHA_REDIRECT_URL: config.redirectUrl,
    FLOWME_ALPHA_HOSTING: config.hosting, FLOWME_ALPHA_M3_CAPACITY: config.capacity,
    FLOWME_ALPHA_TUNNEL_ORIGIN: config.tunnelOrigin }) !== null;
}

export function alphaAuthStorage(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
  // Includes the SDK's versioned PKCE verifier/user keys, but never its default storage probe.
  const allowed = (key: string) => key === ALPHA_AUTH_STORAGE_KEY || key.startsWith(`${ALPHA_AUTH_STORAGE_KEY}-`);
  return {
    getItem(key: string): string | null { if (!allowed(key)) throw Error('alpha-storage-boundary'); return storage.getItem(key); },
    setItem(key: string, value: string) { if (!allowed(key)) throw Error('alpha-storage-boundary'); storage.setItem(key, value); },
    removeItem(key: string) { if (!allowed(key)) throw Error('alpha-storage-boundary'); storage.removeItem(key); },
  };
}

export function hasAlphaAuthFragment(hash:string){
  const values=new URLSearchParams(hash.slice(1));
  return ['access_token','refresh_token','token_hash','provider_token','provider_refresh_token','id_token','error','error_description','error_code','code','sb_flow_id'].some(key=>values.has(key));
}

/** Only PKCE callback params. Never honor user-provided next/redirect or implicit tokens. */
export function readAlphaCallback(url: string, config: AlphaAuthConfig): { code: string; flowId?: string } | null {
  try {
    const parsed = new URL(url);
    if (parsed.pathname !== '/auth/callback' || parsed.hash || !isAlphaBrowserOrigin(config, parsed.origin)) return null;
    const params = parsed.searchParams;
    if ([...params.keys()].some(key => !['code', 'sb_flow_id'].includes(key)) || params.getAll('code').length !== 1 || params.getAll('sb_flow_id').length > 1) return null;
    const code = params.get('code'), flowId = params.get('sb_flow_id') ?? undefined;
    if (!code || !/^[A-Za-z0-9_-]{8,200}$/.test(code) || (flowId && !/^[A-Za-z0-9_-]{8,200}$/.test(flowId))) return null;
    return { code, ...(flowId ? { flowId } : {}) };
  } catch { return null; }
}
