// 시각 알림 1단계: the switch for '이번 차례만 알리지 않기' (occ.put value.notify_off, 20261207110000). Kept apart from
// compute/alarm-plan.ts so other parts read it without the alarm wording.

/**
 * Off hides the round's switch in 자세히 (a build deployed before 02 is applied). It never holds a command back (r3 규칙 2,
 * Codex r2 P1-4): once 02 is applied it stays on the server (90 does not take it out), so a mute already queued on a device
 * is sent as it is, in its place, by any build.
 */
export const ALARM_ONCE_WRITE = true;
