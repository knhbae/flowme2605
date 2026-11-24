// 기록 종류 v3 (Codex int-g r3 P2): a goal row's ring loads after the row; until then its place holds the plain 끝냄 button
// marked data-record-wait. A press on that stand-in is not lost and not taken as the plain button's toggle: it is kept
// here and the ring runs it once when it comes (RecordSlots). Loaded with the today-v4 parts, before any row is shown.
const kept = new Map<string, number>();
const keyOf = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>('[data-record-wait]')?.dataset.recordWait : undefined) || null;
if (typeof window !== 'undefined') {
  let down: { key: string; x: number; y: number } | null = null;
  window.addEventListener('pointerdown', e => { const key = keyOf(e.target); down = key ? { key, x: e.clientX, y: e.clientY } : null; }, true);
  // The stand-in can be swapped for the ring between the press and its click (no click comes then): the release keeps it.
  window.addEventListener('pointerup', e => { if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 10) kept.set(down.key, Date.now()); down = null; }, true);
  window.addEventListener('click', e => { const key = keyOf(e.target); if (!key) return; e.preventDefault(); e.stopPropagation(); kept.set(key, Date.now()); }, true);
}
/** Whether the stand-in for `key` was pressed in the last 3 s (taken once). */
export function takePress(key: string): boolean {
  const at = kept.get(key);
  kept.delete(key);
  return at !== undefined && Date.now() - at < 3000;
}
