import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { waitActive } from './push-switch';

test('old-screen sign-out unsubscribes this browser directly, without loading other code (QA e6f5d9a1)', () => {
  const src = readFileSync(join(process.cwd(), 'components/flow/integrated-poc/AlphaAuthPanel.tsx'), 'utf8');
  const signOut = src.slice(src.indexOf('async function signOut('), src.indexOf('auth/v1/logout?scope=local'));
  assert.match(signOut, /navigator\.serviceWorker\?\.getRegistration\('\/alpha\/'\)\.then\(r => r\?\.pushManager\.getSubscription\(\)\)\.then\(s => s\?\.unsubscribe\(\)\)/);
  assert.ok(!src.includes('push-client'), 'no import of the push code, static or lazy: the flag-off /alpha bundle stays free of it');
});

test('r3 (Codex r2 추가 4): new-screen sign-out drops this browser\'s subscription whatever the preview flag says now', () => {
  const app = readFileSync(join(process.cwd(), 'components/flow/task-unit/TuApp.tsx'), 'utf8');
  const signOut = app.slice(app.indexOf('signOut={async()=>{'), app.indexOf('auth.signOut({scope:\'local\'})'));
  // r5 원칙 5 (Codex r4 P1-11): when push-client cannot load, the browser subscription is still dropped.
  assert.ok(signOut.includes("await loadPushClient().then(m=>m.forgetDevice(pushRequest,undefined,owner),()=>navigator.serviceWorker?.getRegistration('/alpha/').then(r=>r?.pushManager.getSubscription()).then(s=>s?.unsubscribe())).catch(()=>undefined);"));
  assert.ok(!/screen\.preview\)\s*await/.test(signOut) && !signOut.includes('noteDevice('), 'no preview branch left');
  // r4 (G-02): push-client is off the first load; it loads once the screen is ready, for every account, so a later sign-out
  // (offline too) has it.
  assert.ok(app.includes("import type {PushCall} from './settings/push-client';") && !/import \{[^}]*\} from '\.\/settings\/push-client'/.test(app));
  assert.ok(app.includes("const loadPushClient=()=>pushClient??=import('./settings/push-client').catch(e=>{pushClient=undefined;throw e;});"));
  assert.ok(app.includes('if(!ready)return;') && app.includes('void loadPushClient().then(m=>readyPreview?m.reconcileDevice('), 'loaded when ready; the check runs for preview accounts only');
  // forgetDevice unsubscribes the endpoint even when the server's remove fails or is refused (preview off): the push
  // service then answers 410 and the server drops the row, so a later preview never reaches this browser.
  const client = readFileSync(join(process.cwd(), 'components/flow/task-unit/settings/push-client.ts'), 'utf8');
  const forget = client.slice(client.indexOf('export async function forgetDevice('));
  assert.match(forget, /finally \{ clearTimeout\(timer\); \}\s*await sub\.unsubscribe\(\)\.catch\(\(\) => false\);/);
});

// A registration whose worker moves through its states, as the browser reports them.
function registration(start: ServiceWorkerState | 'none', activeAtStart = false) {
  const worker = Object.assign(new EventTarget(), { state: start }) as unknown as ServiceWorker & { state: ServiceWorkerState };
  const reg = { active: activeAtStart ? worker : null, installing: start === 'installing' ? worker : null, waiting: start === 'installed' ? worker : null } as unknown as ServiceWorkerRegistration;
  const move = (state: ServiceWorkerState) => { (worker as { state: ServiceWorkerState }).state = state; if (state === 'activated') (reg as { active: unknown }).active = worker; worker.dispatchEvent(new Event('statechange')); };
  return { reg, move };
}

test('switching on waits for the registered worker itself, not navigator.serviceWorker.ready (QA P1-1)', async () => {
  const { reg, move } = registration('installing');
  let done = false;
  const waiting = waitActive(reg, 2000).then(() => { done = true; });
  await new Promise(r => setTimeout(r, 10));
  assert.equal(done, false);
  move('installed'); move('activating'); move('activated');
  await waiting;
  assert.equal(done, true);
});
test('an already active registration resolves at once; a redundant worker or a stall fails instead of hanging', async () => {
  await waitActive(registration('activated', true).reg);
  const redundant = registration('installing');
  const failing = waitActive(redundant.reg, 2000);
  redundant.move('redundant');
  await assert.rejects(failing, /worker-redundant/);
  await assert.rejects(waitActive(registration('installing').reg, 30), /worker-timeout/);
  await assert.rejects(waitActive(registration('none').reg, 30), /worker-missing/);
});
