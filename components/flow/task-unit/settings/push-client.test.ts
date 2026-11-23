import test from 'node:test';
import assert from 'node:assert/strict';
import { waitActive } from './push-client';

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
