// 시각 알림 1단계: the write switch for '이번 차례만 알리지 않기' (occ.put value.notify_off, 20261207110000) and its send
// gate. Kept apart from compute/alarm-plan.ts so the outbox reads it without the alarm wording.
import type { TuOp } from './ops';

/**
 * A build deployed before 02 is applied (or after 02 is rolled back) turns this off: that database refuses the command
 * (TU001 shape). Off hides the switch and keeps any queued mute in the outbox, unsent (Codex r2 P1-4).
 */
export const ALARM_ONCE_WRITE = true;

/** With the switch off, a command carrying notify_off waits in the outbox whole (never dropped, never sent). */
export const waitsForAlarm = (ops: readonly TuOp[], writeAlarm: boolean) =>
  !writeAlarm && ops.some(op => op.kind === 'occ.put' && Object.hasOwn(op.value, 'notify_off'));
