// 시각 알림 1단계: FNV-1a 32 of the owner id, 8 hex. It tells accounts apart in a push link and in this browser's note of
// its own alarm state without naming the account. No imports: the first-load code (push-client.ts) uses it too.
export function alarmScope(owner: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < owner.length; i++) { h ^= owner.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
