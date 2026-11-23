#!/usr/bin/env node
// Morning summary push (step 1): make one VAPID key pair for the operator. Prints to this terminal only; writes nothing.
// Run once, copy the values straight into the places below, then clear the terminal. Do not paste the private key
// into the repo, the wiki, a brief, a report, a log or a chat.
//
//   node scripts/alpha/push-vapid-keys.mjs
//
// Where each value goes:
//   VAPID_PUBLIC_KEY  -> Edge Function secret VAPID_PUBLIC_KEY, and the app server env FLOWME_ALPHA_PUSH_PUBLIC_KEY
//   VAPID_PRIVATE_KEY -> Edge Function secret VAPID_PRIVATE_KEY only
import { webcrypto } from 'node:crypto';

const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const raw = new Uint8Array(await webcrypto.subtle.exportKey('raw', pair.publicKey));
const jwk = await webcrypto.subtle.exportKey('jwk', pair.privateKey);
const b64url = bytes => Buffer.from(bytes).toString('base64url');
if (raw.length !== 65 || !jwk.d) throw new Error('unexpected key shape');
process.stdout.write('VAPID_PUBLIC_KEY=' + b64url(raw) + '\n');
process.stdout.write('VAPID_PRIVATE_KEY=' + jwk.d + '\n');
process.stdout.write('\nPrivate key shown once. Set it as an Edge Function secret now; it is not stored anywhere.\n');
