// Morning push secrets: Edge Function secrets first, then one read of the Vault (flowme_tu_push_config_v1, service_role
// only) for whatever the env does not set. Plain TypeScript with no Deno globals, so Node tests can load it.
import type { VapidKeys } from './webpush.ts';

export type PushConfig = { keys: VapidKeys; cronToken: string };
export type VaultRow = { vapid_public?: string | null; vapid_private?: string | null; vapid_subject?: string | null; cron_token?: string | null };
export const PUSH_ENV = { publicKey: 'VAPID_PUBLIC_KEY', privateKey: 'VAPID_PRIVATE_KEY', subject: 'VAPID_SUBJECT', cronToken: 'MORNING_PUSH_CRON_TOKEN' } as const;

const value = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * Returns the four values, or null when any of them is missing anywhere or the Vault read fails. The caller answers 500
 * for null and never tells the requester which value was missing. The Vault is read only when the env lacks something.
 */
export async function loadPushConfig(getEnv: (name: string) => string | undefined, readVault: () => Promise<unknown>): Promise<PushConfig | null> {
  const env = {
    publicKey: value(getEnv(PUSH_ENV.publicKey)), privateKey: value(getEnv(PUSH_ENV.privateKey)),
    subject: value(getEnv(PUSH_ENV.subject)), cronToken: value(getEnv(PUSH_ENV.cronToken)),
  };
  let row: VaultRow = {};
  if (!env.publicKey || !env.privateKey || !env.subject || !env.cronToken) {
    try {
      const reply = await readVault();
      const first = Array.isArray(reply) ? reply[0] : reply;
      if (first && typeof first === 'object') row = first as VaultRow;
    } catch { return null; }
  }
  const publicKey = env.publicKey ?? value(row.vapid_public), privateKey = env.privateKey ?? value(row.vapid_private);
  const subject = env.subject ?? value(row.vapid_subject), cronToken = env.cronToken ?? value(row.cron_token);
  if (!publicKey || !privateKey || !subject || !cronToken) return null;
  return { keys: { publicKey, privateKey, subject }, cronToken };
}
